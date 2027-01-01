//! Google 帳號登入，並代替介面存取雲端硬碟。
//!
//! - 用系統瀏覽器登入（OAuth 2.0 + PKCE），結果送回只監聽 127.0.0.1 的一次性網址。
//! - 權限只有 `drive.file`：只能存取本軟體自己建立的檔案。
//! - 長期憑證（refresh token）存在使用者資料夾的 account.json（只有本人可讀），不會交給介面。
//! - 介面只能呼叫雲端硬碟的檔案 API，其他網址一律拒絕。

use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Mutex, Notify};

const CONFIG_JSON: &str = include_str!("../../../../catalog/google.json");
const DRIVE_SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Config {
    client_id: String,
}

#[derive(Clone)]
struct Google {
    client_id: String,
    /// 電腦版程式無法真正保密，Google 說明此欄可省略；有設定時才附上
    client_secret: Option<String>,
    auth_url: String,
    token_url: String,
    api_url: String,
}

impl Google {
    fn load() -> Result<Self, String> {
        let config: Config =
            serde_json::from_str(CONFIG_JSON).map_err(|e| format!("BAD_CONFIG: {e}"))?;
        if config.client_id.is_empty() {
            return Err("NOT_CONFIGURED: 還沒有設定 Google 用戶端 ID".into());
        }
        Ok(Self {
            client_id: config.client_id,
            client_secret: option_env!("LAP_GOOGLE_CLIENT_SECRET")
                .filter(|s| !s.is_empty())
                .map(Into::into),
            auth_url: "https://accounts.google.com/o/oauth2/v2/auth".into(),
            token_url: "https://oauth2.googleapis.com/token".into(),
            api_url: "https://www.googleapis.com".into(),
        })
    }
}

#[derive(Serialize, Deserialize, Clone)]
struct Saved {
    id: String,
    email: String,
    refresh_token: String,
}

#[derive(Serialize)]
pub struct AccountInfo {
    id: String,
    email: String,
}

impl From<Saved> for AccountInfo {
    fn from(s: Saved) -> Self {
        Self { id: s.id, email: s.email }
    }
}

struct Access {
    account: String,
    token: String,
    expires: Instant,
}

#[derive(Default)]
pub struct AccountState {
    access: Mutex<Option<Access>>,
    cancel: Notify,
}

/// 登入完成後在瀏覽器顯示的文字（由介面提供，方便翻譯）
#[derive(Deserialize)]
pub struct BrowserPage {
    ok: String,
    failed: String,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: u64,
    refresh_token: Option<String>,
    id_token: Option<String>,
    #[serde(default)]
    scope: String,
}

#[derive(Deserialize)]
struct Claims {
    sub: String,
    #[serde(default)]
    email: String,
}

// ── 憑證檔 ──

fn account_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| format!("IO: {e}"))?;
    Ok(dir.join("account.json"))
}

fn read_saved(path: &Path) -> Option<Saved> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

fn write_saved(path: &Path, saved: &Saved) -> std::io::Result<()> {
    use std::io::Write;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    // 先刪掉舊檔，確保新檔的權限正確
    remove_saved(path)?;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)?.write_all(&serde_json::to_vec(saved)?)
}

fn remove_saved(path: &Path) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

// ── 登入流程 ──

fn random_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| format!("RANDOM: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn auth_url(google: &Google, redirect: &str, state: &str, verifier: &str) -> Result<String, String> {
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let scope = format!("openid email {DRIVE_SCOPE}");
    reqwest::Url::parse_with_params(
        &google.auth_url,
        &[
            ("client_id", google.client_id.as_str()),
            ("redirect_uri", redirect),
            ("response_type", "code"),
            ("scope", &scope),
            ("state", state),
            ("code_challenge", &challenge),
            ("code_challenge_method", "S256"),
            ("access_type", "offline"),
            // 每次都讓使用者選帳號，多人共用電腦時才不會登入到別人的
            ("prompt", "select_account consent"),
        ],
    )
    .map(String::from)
    .map_err(|e| format!("BAD_URL: {e}"))
}

#[derive(Debug, PartialEq)]
enum Callback {
    Code(String),
    Denied(String),
    /// 不是這次登入的結果（例如瀏覽器要網站圖示），繼續等
    Ignore,
}

fn parse_callback(request_line: &str, state: &str) -> Callback {
    let mut parts = request_line.split_whitespace();
    let (Some("GET"), Some(target)) = (parts.next(), parts.next()) else {
        return Callback::Ignore;
    };
    let Ok(url) = reqwest::Url::parse(&format!("http://127.0.0.1{target}")) else {
        return Callback::Ignore;
    };
    let get = |name: &str| url.query_pairs().find(|(k, _)| k == name).map(|(_, v)| v.into_owned());
    if url.path() != "/" || get("state").as_deref() != Some(state) {
        return Callback::Ignore;
    }
    match (get("code"), get("error")) {
        (Some(code), _) => Callback::Code(code),
        (None, Some(error)) => Callback::Denied(error),
        _ => Callback::Ignore,
    }
}

/// 讀取 HTTP 請求的第一行
async fn read_request_line(stream: &mut TcpStream) -> std::io::Result<String> {
    let mut data = Vec::new();
    let mut buf = [0u8; 2048];
    while !data.windows(4).any(|w| w == b"\r\n\r\n") && data.len() < 32 * 1024 {
        let n = stream.read(&mut buf).await?;
        if n == 0 {
            break;
        }
        data.extend_from_slice(&buf[..n]);
    }
    let text = String::from_utf8_lossy(&data);
    Ok(text.lines().next().unwrap_or_default().to_string())
}

async fn respond(stream: &mut TcpStream, status: &str, message: &str) {
    let message = message.replace('&', "&amp;").replace('<', "&lt;");
    let body = format!(
        "<!doctype html><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\">\
         <body style=\"font:20px system-ui;display:grid;place-items:center;min-height:90vh;margin:16px\"><p>{message}</p>"
    );
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes()).await;
    let _ = stream.write_all(body.as_bytes()).await;
    let _ = stream.shutdown().await;
}

/// 等瀏覽器帶著登入結果回來，並換成憑證
async fn wait_for_sign_in(
    google: &Google,
    listener: TcpListener,
    redirect: &str,
    state: &str,
    verifier: &str,
    page: &BrowserPage,
) -> Result<(Saved, Access), String> {
    loop {
        let (mut stream, _) = listener.accept().await.map_err(|e| format!("IO: {e}"))?;
        // 瀏覽器可能先開一條不送資料的連線，不能讓它卡住
        let line = tokio::time::timeout(Duration::from_secs(5), read_request_line(&mut stream)).await;
        let Ok(Ok(line)) = line else { continue };
        let result = match parse_callback(&line, state) {
            Callback::Ignore => {
                respond(&mut stream, "404 Not Found", "").await;
                continue;
            }
            Callback::Denied(error) => Err(format!("CANCELLED: {error}")),
            Callback::Code(code) => exchange(google, &code, redirect, verifier).await,
        };
        let text = if result.is_ok() { &page.ok } else { &page.failed };
        respond(&mut stream, "200 OK", text).await;
        return result;
    }
}

async fn token_request(google: &Google, mut form: Vec<(&str, &str)>) -> Result<TokenResponse, String> {
    form.push(("client_id", &google.client_id));
    if let Some(secret) = &google.client_secret {
        form.push(("client_secret", secret));
    }
    let res = client()?
        .post(&google.token_url)
        .form(&form)
        .send()
        .await
        .map_err(network)?;
    let status = res.status();
    let text = res.text().await.map_err(network)?;
    if status.is_success() {
        return serde_json::from_str(&text).map_err(|e| format!("CLOUD: {e}"));
    }
    // 使用者取消授權或憑證過期
    if text.contains("invalid_grant") {
        return Err(format!("SIGNED_OUT: {text}"));
    }
    Err(format!("CLOUD: HTTP {status} {text}"))
}

async fn exchange(google: &Google, code: &str, redirect: &str, verifier: &str) -> Result<(Saved, Access), String> {
    let token = token_request(
        google,
        vec![
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", redirect),
            ("code_verifier", verifier),
        ],
    )
    .await?;
    // 使用者可以在 Google 的畫面取消勾選雲端硬碟
    if !token.scope.split(' ').any(|s| s == DRIVE_SCOPE) {
        return Err("DRIVE_NOT_ALLOWED".into());
    }
    let claims = token.id_token.as_deref().and_then(claims).ok_or("CLOUD: 沒有帳號資料")?;
    let refresh_token = token.refresh_token.clone().ok_or("CLOUD: 沒有長期憑證")?;
    let access = access(&claims.sub, &token);
    Ok((Saved { id: claims.sub, email: claims.email, refresh_token }, access))
}

/// 讀取 ID token 的內容。它是直接從 Google 以 HTTPS 取得的，所以不需要另外驗證簽章。
fn claims(id_token: &str) -> Option<Claims> {
    let payload = URL_SAFE_NO_PAD.decode(id_token.split('.').nth(1)?).ok()?;
    serde_json::from_slice(&payload).ok()
}

fn access(account: &str, token: &TokenResponse) -> Access {
    Access {
        account: account.into(),
        token: token.access_token.clone(),
        // 提早一分鐘更新，避免傳到一半過期
        expires: Instant::now() + Duration::from_secs(token.expires_in.saturating_sub(60)),
    }
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| format!("UNKNOWN: {e}"))
}

fn network(e: reqwest::Error) -> String {
    format!("NETWORK: {}", e.without_url())
}

// ── 雲端硬碟 ──

#[derive(Serialize)]
pub struct DriveResponse {
    status: u16,
    /// base64
    body: String,
}

/// 只允許雲端硬碟的檔案 API
fn drive_url(api: &str, path: &str) -> Result<reqwest::Url, String> {
    let base = reqwest::Url::parse(api).map_err(|e| format!("BAD_URL: {e}"))?;
    let url = base.join(path).map_err(|e| format!("BAD_URL: {e}"))?;
    let files = |prefix: &str| {
        url.path()
            .strip_prefix(prefix)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
    };
    if url.origin() != base.origin() || !(files("/drive/v3/files") || files("/upload/drive/v3/files")) {
        return Err("FORBIDDEN: 不允許的網址".into());
    }
    Ok(url)
}

async fn access_token(google: &Google, state: &AccountState, saved: &Saved) -> Result<String, String> {
    let mut current = state.access.lock().await;
    if let Some(a) = current.as_ref() {
        if a.account == saved.id && a.expires > Instant::now() {
            return Ok(a.token.clone());
        }
    }
    let token = token_request(
        google,
        vec![("grant_type", "refresh_token"), ("refresh_token", &saved.refresh_token)],
    )
    .await?;
    let fresh = access(&saved.id, &token);
    let value = fresh.token.clone();
    *current = Some(fresh);
    Ok(value)
}

async fn send_drive(
    google: &Google,
    state: &AccountState,
    saved: &Saved,
    method: &str,
    path: &str,
    content_type: Option<String>,
    body: Option<Vec<u8>>,
) -> Result<DriveResponse, String> {
    let method = match method {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        "PATCH" => reqwest::Method::PATCH,
        _ => return Err("FORBIDDEN: 不允許的動作".into()),
    };
    let token = access_token(google, state, saved).await?;
    let mut req = client()?
        .request(method, drive_url(&google.api_url, path)?)
        .bearer_auth(token);
    if let Some(t) = content_type {
        req = req.header(reqwest::header::CONTENT_TYPE, t);
    }
    if let Some(b) = body {
        req = req.body(b);
    }
    let res = req.send().await.map_err(network)?;
    let status = res.status().as_u16();
    if status == 401 {
        // 下次重新換一個短期憑證
        *state.access.lock().await = None;
    }
    let bytes = res.bytes().await.map_err(network)?;
    Ok(DriveResponse { status, body: STANDARD.encode(bytes) })
}

// ── 給介面呼叫的指令 ──

#[tauri::command]
pub fn account_current(app: AppHandle) -> Result<Option<AccountInfo>, String> {
    Ok(read_saved(&account_file(&app)?).map(Into::into))
}

/// 開啟瀏覽器登入，完成後回傳帳號
#[tauri::command]
pub async fn account_sign_in(
    app: AppHandle,
    state: State<'_, AccountState>,
    page: BrowserPage,
) -> Result<AccountInfo, String> {
    let google = Google::load()?;
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| format!("IO: {e}"))?;
    let port = listener.local_addr().map_err(|e| format!("IO: {e}"))?.port();
    let redirect = format!("http://127.0.0.1:{port}");
    let (csrf, verifier) = (random_token()?, random_token()?);
    let url = auth_url(&google, &redirect, &csrf, &verifier)?;

    // 先開始等取消，再開瀏覽器，才不會漏掉
    let cancelled = state.cancel.notified();
    tokio::pin!(cancelled);
    cancelled.as_mut().enable();
    open::that_detached(url).map_err(|e| format!("UNKNOWN: 無法開啟瀏覽器：{e}"))?;

    let (saved, access) = tokio::select! {
        r = wait_for_sign_in(&google, listener, &redirect, &csrf, &verifier, &page) => r?,
        _ = &mut cancelled => return Err("CANCELLED".into()),
        _ = tokio::time::sleep(SIGN_IN_TIMEOUT) => return Err("TIMEOUT".into()),
    };
    write_saved(&account_file(&app)?, &saved).map_err(|e| format!("UNKNOWN: {e}"))?;
    *state.access.lock().await = Some(access);
    Ok(saved.into())
}

#[tauri::command]
pub fn account_cancel(state: State<'_, AccountState>) {
    state.cancel.notify_waiters();
}

/// 登出這台電腦。不向 Google 撤銷授權，因為那會讓其他電腦也一起登出。
#[tauri::command]
pub async fn account_sign_out(app: AppHandle, state: State<'_, AccountState>) -> Result<(), String> {
    remove_saved(&account_file(&app)?).map_err(|e| format!("UNKNOWN: {e}"))?;
    *state.access.lock().await = None;
    Ok(())
}

#[tauri::command]
pub async fn drive_request(
    app: AppHandle,
    state: State<'_, AccountState>,
    account: String,
    method: String,
    path: String,
    content_type: Option<String>,
    body: Option<String>,
) -> Result<DriveResponse, String> {
    // 換帳號後，上一個帳號還沒做完的同步不可以寫進新帳號
    let saved = read_saved(&account_file(&app)?)
        .filter(|s| s.id == account)
        .ok_or("SIGNED_OUT")?;
    let body = body
        .map(|b| STANDARD.decode(b))
        .transpose()
        .map_err(|e| format!("UNKNOWN: {e}"))?;
    send_drive(&Google::load()?, &state, &saved, &method, &path, content_type, body).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn google(base: &str) -> Google {
        Google {
            client_id: "cid".into(),
            client_secret: None,
            auth_url: "https://accounts.google.com/o/oauth2/v2/auth".into(),
            token_url: format!("{base}/token"),
            api_url: base.into(),
        }
    }

    fn saved() -> Saved {
        Saved { id: "u1".into(), email: "a@example.com".into(), refresh_token: "r1".into() }
    }

    fn page() -> BrowserPage {
        BrowserPage { ok: "完成".into(), failed: "失敗".into() }
    }

    fn json(status: &str, body: &str) -> String {
        format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
    }

    /// 依序回傳固定內容的假伺服器；回傳收到的請求
    async fn serve(responses: Vec<String>) -> (String, tokio::task::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move {
            let mut seen = vec![];
            for response in responses {
                let (mut s, _) = listener.accept().await.unwrap();
                let mut data = vec![];
                let mut buf = [0u8; 4096];
                loop {
                    let n = s.read(&mut buf).await.unwrap();
                    data.extend_from_slice(&buf[..n]);
                    let text = String::from_utf8_lossy(&data).to_string();
                    if let Some((head, body)) = text.split_once("\r\n\r\n") {
                        let len = head
                            .to_lowercase()
                            .lines()
                            .find_map(|l| l.strip_prefix("content-length: ").map(|v| v.parse::<usize>().unwrap()))
                            .unwrap_or(0);
                        if body.len() >= len {
                            seen.push(text);
                            break;
                        }
                    }
                }
                s.write_all(response.as_bytes()).await.unwrap();
            }
            seen
        });
        (base, task)
    }

    fn token_json(scope: &str) -> String {
        let id = URL_SAFE_NO_PAD.encode(r#"{"sub":"u1","email":"a@example.com"}"#);
        format!(
            r#"{{"access_token":"t1","expires_in":3600,"refresh_token":"r1","id_token":"h.{id}.s","scope":"openid {scope}"}}"#
        )
    }

    async fn browser(port: u16, target: &str) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        s.write_all(format!("GET {target} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes()).await.unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).await.unwrap();
        out
    }

    #[test]
    fn auth_url_uses_pkce_and_minimal_scope() {
        // RFC 7636 附錄 B 的範例
        let url = auth_url(&google("http://x"), "http://127.0.0.1:9", "st", "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk").unwrap();
        assert!(url.contains("code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"));
        assert!(url.contains("scope=openid+email+https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fdrive.file&"));
    }

    #[test]
    fn callback_requires_matching_state() {
        assert_eq!(parse_callback("GET /?state=s&code=a%2Fb HTTP/1.1", "s"), Callback::Code("a/b".into()));
        assert_eq!(parse_callback("GET /?state=s&error=access_denied HTTP/1.1", "s"), Callback::Denied("access_denied".into()));
        assert_eq!(parse_callback("GET /?state=other&code=a HTTP/1.1", "s"), Callback::Ignore);
        assert_eq!(parse_callback("GET /favicon.ico HTTP/1.1", "s"), Callback::Ignore);
        assert_eq!(parse_callback("POST /?state=s&code=a HTTP/1.1", "s"), Callback::Ignore);
    }

    #[test]
    fn only_drive_files_api_is_reachable() {
        let api = "https://www.googleapis.com";
        assert!(drive_url(api, "/drive/v3/files?q=x").is_ok());
        assert!(drive_url(api, "/upload/drive/v3/files/abc?uploadType=media").is_ok());
        for bad in [
            "https://evil.example/drive/v3/files",
            "//evil.example/drive/v3/files",
            "/drive/v3/files/../../../oauth2/v3/userinfo",
            "/drive/v3/filesystem",
            "/gmail/v1/users/me/messages",
        ] {
            assert!(drive_url(api, bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn saved_account_is_private_and_removable() {
        let path = std::env::temp_dir().join(format!("lap-account-{}/account.json", std::process::id()));
        write_saved(&path, &saved()).unwrap();
        write_saved(&path, &saved()).unwrap();
        assert_eq!(read_saved(&path).unwrap().email, "a@example.com");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        remove_saved(&path).unwrap();
        remove_saved(&path).unwrap();
        assert!(read_saved(&path).is_none());
    }

    #[tokio::test]
    async fn signs_in_through_the_browser() {
        let (base, server) = serve(vec![json("200 OK", &token_json(DRIVE_SCOPE))]).await;
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let (g, p) = (google(&base), page());
        let (result, html) = tokio::join!(
            wait_for_sign_in(&g, listener, "http://127.0.0.1:1", "s", "ver", &p),
            async {
                assert!(browser(port, "/favicon.ico").await.starts_with("HTTP/1.1 404"));
                browser(port, "/?state=s&code=c1").await
            }
        );
        let (saved, access) = result.unwrap();
        assert_eq!((saved.id.as_str(), saved.refresh_token.as_str(), access.token.as_str()), ("u1", "r1", "t1"));
        assert!(html.contains("完成"));
        let sent = &server.await.unwrap()[0];
        assert!(sent.contains("code=c1") && sent.contains("code_verifier=ver") && !sent.contains("client_secret"));
    }

    #[tokio::test]
    async fn rejects_sign_in_without_drive_permission() {
        let (base, _server) = serve(vec![json("200 OK", &token_json("email"))]).await;
        assert_eq!(exchange(&google(&base), "c", "r", "v").await.err().unwrap(), "DRIVE_NOT_ALLOWED");
    }

    #[tokio::test]
    async fn refreshes_once_and_reuses_the_token() {
        let (base, server) = serve(vec![
            json("200 OK", r#"{"access_token":"t2","expires_in":3600}"#),
            json("200 OK", "one"),
            json("200 OK", "two"),
        ])
        .await;
        let (g, state) = (google(&base), AccountState::default());
        let first = send_drive(&g, &state, &saved(), "GET", "/drive/v3/files", None, None).await.unwrap();
        assert_eq!((first.status, first.body), (200, STANDARD.encode("one")));
        send_drive(&g, &state, &saved(), "POST", "/upload/drive/v3/files", Some("image/png".into()), Some(b"png".to_vec()))
            .await
            .unwrap();
        let seen = server.await.unwrap();
        assert!(seen[0].contains("refresh_token=r1"));
        assert!(seen[1].to_lowercase().contains("authorization: bearer t2"));
        assert!(seen[2].contains("image/png") && seen[2].ends_with("png"));
    }

    #[tokio::test]
    async fn reports_expired_sign_in() {
        let (base, _server) = serve(vec![json("400 Bad Request", r#"{"error":"invalid_grant"}"#)]).await;
        let err = send_drive(&google(&base), &AccountState::default(), &saved(), "GET", "/drive/v3/files", None, None)
            .await
            .err()
            .unwrap();
        assert!(err.starts_with("SIGNED_OUT"));
    }
}

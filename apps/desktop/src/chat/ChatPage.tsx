import { useEffect, useMemo, useRef, useState } from 'react';
import type { EngineCapabilities, EngineError, GenerationParams, JobProgress, ModelInfo } from '@lap/engine-api';
import { SIZE_PRESETS } from '../components/GenerateForm';
import { imageKey } from '../components/image';
import { ProgressBar } from '../components/ProgressBar';
import type { SaveImage } from '../components/SaveButton';
import { Viewer } from '../components/Viewer';
import { catalogFor, DEFAULT_STYLE, type DrawnImage, type PromptInput } from '../draw/prompt';
import { zhTW as t } from '../i18n/zh-TW';
import { replyText } from './reply';
import { loadChat, saveChat, type ChatMessage } from './store';
import { emptyScene, sceneText, understand, type Scene } from './understand';
import './chat.css';

export interface RunResult {
  images: DrawnImage[];
  error?: EngineError;
}

interface Props {
  caps: EngineCapabilities;
  models: ModelInfo[];
  /** 繪圖頁目前的設定：模型、步數、負面提示詞等都沿用 */
  params: GenerationParams;
  autoQuality: boolean;
  images: DrawnImage[];
  running: boolean;
  progress: JobProgress | null;
  onRun: (p: GenerationParams, input: PromptInput) => Promise<RunResult>;
  onCancel: () => void;
  onReuse: (img: DrawnImage) => void;
  onSave?: SaveImage;
  onDownloadModels?: () => void;
}

let counter = 0;
const newId = () => `${Date.now()}-${++counter}`;

/** 對話式畫圖：說想畫什麼，圖出現在對話裡，再用一句話接著改 */
export function ChatPage(props: Props) {
  const { caps, models, params, autoQuality, images, running, progress, onRun, onCancel, onReuse, onSave, onDownloadModels } = props;
  const saved = useMemo(loadChat, []);
  const [messages, setMessages] = useState<ChatMessage[]>(saved.messages);
  const [scene, setScene] = useState<Scene>(() => saved.scene ?? emptyScene(DEFAULT_STYLE));
  /** 接下來要接著改的圖 */
  const [active, setActive] = useState<string | null>(() => [...saved.messages].reverse().find((m) => m.images?.length)?.images?.[0] ?? null);
  const [pending, setPending] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  const byKey = useMemo(() => new Map(images.map((i) => [imageKey(i), i])), [images]);
  const model = models.find((m) => m.id === params.modelId);
  const source = active ? byKey.get(active) : undefined;

  useEffect(() => saveChat({ scene, messages }), [scene, messages]);
  useEffect(() => {
    if (messages.length > 0) endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [messages.length, pending]);

  const send = async (text: string) => {
    if (!text.trim() || running || pending || !model) return;
    setDraft('');
    const u = understand(text, scene, Boolean(source));
    const size = SIZE_PRESETS[model.family].find((s) => s.kind === u.scene.shape) ?? SIZE_PRESETS[model.family][0]!;
    // 小修改才拿上一張接著改；換場景、換主角或換尺寸時，重畫的效果比較好
    const keep = u.kind === 'edit' && !u.fresh && caps.img2img && source?.width === size.w && source.height === size.h;
    const reply: ChatMessage = { id: newId(), role: 'app', text: replyText(u, keep) };
    setMessages((m) => [...m, { id: newId(), role: 'user', text }, reply]);
    setScene(u.scene);
    if (u.kind === 'none') return;

    setPending(reply.id);
    const prompt = sceneText(u.scene.items);
    const result = await onRun(
      {
        ...params,
        negativePrompt: [params.negativePrompt, sceneText(u.scene.avoid)].filter((x) => x.trim()).join(', '),
        width: size.w,
        height: size.h,
        batchCount: Math.min(u.count, caps.maxBatchCount),
        seed: -1,
        ...(keep ? { initImage: source.dataUrl } : {}),
        prompt,
      },
      { prompt, styleId: u.scene.styleId, autoQuality },
    );
    setPending(null);
    const keys = result.images.map(imageKey);
    if (keys[0]) setActive(keys[0]);
    const note = result.error ? t.errors[result.error.code] : keys.length === 0 ? t.progress.cancelled : '';
    setMessages((m) =>
      m.map((x) =>
        x.id === reply.id
          ? { ...x, images: keys, error: Boolean(result.error), text: [x.text, note].filter(Boolean).join('\n') }
          : x,
      ),
    );
  };

  const restart = () => {
    setMessages([]);
    setScene(emptyScene(DEFAULT_STYLE));
    setActive(null);
  };

  const suggestions = scene.items.length > 0 && source ? t.chat.followUps : t.chat.examples;

  return (
    <div className="chat">
      <div className="chat-log" role="log" aria-label={t.chat.title}>
        {messages.length === 0 && (
          <div className="chat-hello">
            <h2>{t.chat.hello}</h2>
            <p className="muted">{t.chat.intro}</p>
          </div>
        )}
        {messages.map((m) => (
          <article key={m.id} className={`msg msg-${m.role}`} aria-label={m.role === 'user' ? t.chat.you : t.chat.app}>
            <p className="msg-text">{m.text}</p>
            {m.id === pending && progress && <ProgressBar progress={progress} />}
            {m.images?.map((key) => {
              const img = byKey.get(key);
              if (!img) {
                return (
                  <p key={key} className="muted small">
                    {t.chat.gone}
                  </p>
                );
              }
              return (
                <div key={key} className="msg-image">
                  <Viewer image={img} onReuse={onReuse} onSave={onSave} />
                  {key === active ? (
                    <p className="small msg-active">{t.chat.active}</p>
                  ) : (
                    <button type="button" className="chip" disabled={Boolean(pending)} onClick={() => setActive(key)}>
                      {t.chat.useThis}
                    </button>
                  )}
                </div>
              );
            })}
          </article>
        ))}
        {!running && !pending && model && (
          <div className="chips">
            {suggestions.map((s) => (
              <button key={s} type="button" className="chip" onClick={() => void send(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        <div ref={endRef} className="chat-end" />
      </div>

      <div className="dock">
        {!model ? (
          <div className="chat-bar">
            <span className="muted">{t.chat.needModel}</span>
            {onDownloadModels && (
              <button type="button" className="primary" onClick={onDownloadModels}>
                {t.models.goDownload}
              </button>
            )}
          </div>
        ) : (
          <>
            <form
              className="chat-bar"
              onSubmit={(e) => {
                e.preventDefault();
                void send(draft);
              }}
            >
              <textarea
                rows={1}
                aria-label={t.chat.input}
                placeholder={source ? t.chat.placeholderEdit : t.chat.placeholder}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  // 注音等輸入法選字時也會按 Enter，那時不送出（229 是 Safari 的情況）
                  if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
                  e.preventDefault();
                  void send(draft);
                }}
              />
              {running ? (
                <button type="button" className="danger" onClick={onCancel}>
                  {t.form.cancel}
                </button>
              ) : (
                <button type="submit" className="primary" disabled={!draft.trim()}>
                  {t.chat.send}
                </button>
              )}
            </form>
            <div className="chat-foot small muted">
              <span>
                {t.chat.model}
                {catalogFor(model)?.name ?? model.name}
              </span>
              {messages.length > 0 && !running && (
                <button type="button" className="link" onClick={restart}>
                  {t.chat.restart}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

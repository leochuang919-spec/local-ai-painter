// Windows 發行版不顯示額外的命令列視窗
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    local_ai_painter_lib::run()
}

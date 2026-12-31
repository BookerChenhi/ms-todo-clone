use crate::{config::DesktopConfig, wallpaper::BackgroundSample};

/// Builds a self-contained JS snippet that injects/updates adaptive Desktop Stick CSS
/// inside the WebView2 page (works with Cloudflare Pages, Self-Hosted, and Pure Local builds).
pub fn build_stick_eval_script(
    cfg: &DesktopConfig,
    sample: &BackgroundSample,
    hotkey_label: &str,
) -> String {
    if !cfg.stick_mode {
        return r#"
(function () {
  document.documentElement.removeAttribute('data-desktop-stick');
  document.documentElement.removeAttribute('data-stick-tone');
  var styleEl = document.getElementById('ms-todo-desktop-stick-style');
  if (styleEl) styleEl.remove();
  var hintEl = document.getElementById('ms-todo-stick-hint');
  if (hintEl) hintEl.remove();
})();
"#
        .to_string();
    }

    let opacity = cfg.stick_opacity.clamp(35, 100);
    let is_opaque = opacity >= 98;
    let is_dark = sample.is_dark_bg;
    let busy_boost: f32 = if sample.is_busy { 0.11 } else { 0.0 };

    let level = (opacity as f32) / 100.0;

    // Centered top hint pill so it NEVER overlaps the right-side Detail Drawer ✓ / × buttons!
    let hint_pos_css = r#"
  position: fixed;
  top: 4px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 9999;
  font-size: 11px;
  padding: 2px 10px;
  border-radius: 999px;
  pointer-events: none;
  white-space: nowrap;
  transition: opacity 0.2s ease;
  backdrop-filter: blur(8px);
"#;

    let css = if is_opaque {
        let border_col = if is_dark {
            "rgba(255, 255, 255, 0.18)"
        } else {
            "rgba(0, 0, 0, 0.14)"
        };
        format!(
            r#"
html[data-desktop-stick="true"] body {{
  overflow: hidden !important;
  user-select: none;
}}
html[data-desktop-stick="true"] input,
html[data-desktop-stick="true"] textarea {{
  user-select: text;
}}
html[data-desktop-stick="true"] .todo-shell {{
  border: 1px solid {border_col} !important;
  border-radius: 10px !important;
  overflow: hidden !important;
}}
#ms-todo-stick-hint {{
{hint_pos_css}
  background: rgba(0, 0, 0, 0.45);
  color: rgba(255, 255, 255, 0.92);
  opacity: 0.35;
}}
html[data-desktop-stick="true"]:hover #ms-todo-stick-hint {{
  opacity: 0.88;
}}
"#
        )
    } else if is_dark {
        // Dark desktop wallpaper -> frosted dark tinted veil + crisp white text everywhere (including detail quick presets!)
        let tint_r = ((sample.r as f32) * 0.24).round() as u8;
        let tint_g = ((sample.g as f32) * 0.24).round() as u8;
        let tint_b = ((sample.b as f32) * 0.24).round() as u8;

        let main_alpha = ((level - 0.30).clamp(0.08, 0.72) + busy_boost).min(0.84);
        let side_alpha = (main_alpha + 0.12).min(0.88);
        let card_alpha = ((level - 0.14).clamp(0.26, 0.78) + busy_boost).min(0.88);
        let card_hover_alpha = (card_alpha + 0.10).min(0.94);
        let detail_alpha = (side_alpha + 0.10).min(0.94);

        format!(
            r#"
html[data-desktop-stick="true"],
html[data-desktop-stick="true"] body,
html[data-desktop-stick="true"] #root,
html[data-desktop-stick="true"] #root > div,
html[data-desktop-stick="true"] .fui-FluentProvider {{
  background: transparent !important;
  background-color: transparent !important;
}}
html[data-desktop-stick="true"] .todo-shell {{
  background: rgba({tint_r}, {tint_g}, {tint_b}, {main_alpha:.2}) !important;
  border: 1px solid rgba(255, 255, 255, 0.16) !important;
  border-radius: 12px !important;
  overflow: hidden !important;
  --todo-text-primary: #ffffff;
  --todo-text-secondary: rgba(255, 255, 255, 0.82);
  --todo-accent: #7cc4ff;
  --todo-danger: #ff8f8f;
  --todo-border: rgba(255, 255, 255, 0.16);
  --todo-sidebar-bg: rgba({tint_r}, {tint_g}, {tint_b}, {side_alpha:.2});
  --todo-sidebar-hover: rgba(255, 255, 255, 0.12);
  --todo-sidebar-active: rgba(124, 196, 255, 0.22);
  --todo-surface: rgba(18, 22, 30, {card_alpha:.2});
  --todo-surface-subtle: rgba(14, 18, 26, {detail_alpha:.2});
}}
html[data-desktop-stick="true"] .todo-sidebar {{
  background: rgba({tint_r}, {tint_g}, {tint_b}, {side_alpha:.2}) !important;
  border-right: 1px solid rgba(255, 255, 255, 0.14) !important;
  color: #ffffff !important;
  backdrop-filter: blur(12px);
}}
html[data-desktop-stick="true"] .todo-sidebar *,
html[data-desktop-stick="true"] .todo-sidebar button {{
  color: #ffffff;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.65);
}}
html[data-desktop-stick="true"] .todo-sidebar input {{
  color: #ffffff !important;
  background: rgba(255, 255, 255, 0.10) !important;
}}
html[data-desktop-stick="true"] .todo-sidebar input::placeholder {{
  color: rgba(255, 255, 255, 0.65) !important;
}}
html[data-desktop-stick="true"] .todo-main {{
  background: transparent !important;
}}
html[data-desktop-stick="true"] .todo-main-header,
html[data-desktop-stick="true"] .todo-list-title,
html[data-desktop-stick="true"] .todo-list-subtitle {{
  color: #ffffff !important;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.78) !important;
}}
html[data-desktop-stick="true"] .task-row {{
  background: rgba(16, 20, 28, {card_alpha:.2}) !important;
  border: 1px solid rgba(255, 255, 255, 0.15) !important;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.22) !important;
  backdrop-filter: blur(10px);
}}
html[data-desktop-stick="true"] .task-row:hover {{
  background: rgba(22, 28, 38, {card_hover_alpha:.2}) !important;
}}
html[data-desktop-stick="true"] .task-row.selected {{
  background: rgba(34, 52, 78, {card_hover_alpha:.2}) !important;
  box-shadow: inset 0 0 0 1.5px #7cc4ff !important;
}}
html[data-desktop-stick="true"] .task-title {{
  color: #ffffff !important;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.72);
}}
html[data-desktop-stick="true"] .task-title.completed {{
  color: rgba(255, 255, 255, 0.62) !important;
}}
html[data-desktop-stick="true"] .task-meta,
html[data-desktop-stick="true"] .task-star-btn {{
  color: rgba(255, 255, 255, 0.82) !important;
}}
html[data-desktop-stick="true"] .task-meta-item.reminder-chip,
html[data-desktop-stick="true"] .task-star-btn.important {{
  color: #7cc4ff !important;
}}
html[data-desktop-stick="true"] .task-check-btn {{
  border-color: rgba(255, 255, 255, 0.78) !important;
}}
html[data-desktop-stick="true"] .add-task-box {{
  background: rgba(16, 20, 28, {card_hover_alpha:.2}) !important;
  border: 1px solid rgba(255, 255, 255, 0.22) !important;
  backdrop-filter: blur(12px);
}}
html[data-desktop-stick="true"] .add-task-input {{
  color: #ffffff !important;
}}
html[data-desktop-stick="true"] .add-task-input::placeholder {{
  color: rgba(255, 255, 255, 0.70) !important;
}}
html[data-desktop-stick="true"] .add-task-tools button {{
  color: #ffffff !important;
}}
html[data-desktop-stick="true"] .todo-detail,
html[data-desktop-stick="true"] .detail-topbar,
html[data-desktop-stick="true"] .detail-footer {{
  background: rgba(16, 20, 28, {detail_alpha:.2}) !important;
  color: #ffffff !important;
  border-color: rgba(255, 255, 255, 0.16) !important;
  backdrop-filter: blur(14px);
}}
html[data-desktop-stick="true"] .detail-topbar-title {{
  color: rgba(255, 255, 255, 0.90) !important;
}}
html[data-desktop-stick="true"] .todo-detail .detail-card {{
  background: rgba(255, 255, 255, 0.08) !important;
  color: #ffffff !important;
  border: 1px solid rgba(255, 255, 255, 0.16) !important;
}}
html[data-desktop-stick="true"] .todo-detail textarea,
html[data-desktop-stick="true"] .todo-detail input,
html[data-desktop-stick="true"] .todo-detail .detail-date-input {{
  background: rgba(255, 255, 255, 0.10) !important;
  color: #ffffff !important;
  border-color: rgba(255, 255, 255, 0.22) !important;
  color-scheme: dark !important;
}}
html[data-desktop-stick="true"] .todo-detail .detail-title-input,
html[data-desktop-stick="true"] .todo-detail .detail-step-input {{
  background: transparent !important;
  border-color: transparent !important;
}}
html[data-desktop-stick="true"] .todo-detail .detail-step-input:focus {{
  background: rgba(255, 255, 255, 0.12) !important;
}}
html[data-desktop-stick="true"] .todo-detail input::placeholder,
html[data-desktop-stick="true"] .todo-detail textarea::placeholder {{
  color: rgba(255, 255, 255, 0.58) !important;
}}
html[data-desktop-stick="true"] .todo-detail label,
html[data-desktop-stick="true"] .todo-detail .paste-hint {{
  color: rgba(255, 255, 255, 0.88) !important;
}}
html[data-desktop-stick="true"] .todo-detail .preset-chip {{
  background: rgba(255, 255, 255, 0.14) !important;
  color: #ffffff !important;
  border: 1px solid rgba(255, 255, 255, 0.26) !important;
}}
html[data-desktop-stick="true"] .todo-detail .preset-chip:hover {{
  background: rgba(255, 255, 255, 0.26) !important;
  border-color: #7cc4ff !important;
  color: #ffffff !important;
}}
html[data-desktop-stick="true"] .todo-detail .preset-chip.active {{
  background: #2564cf !important;
  border-color: #7cc4ff !important;
  color: #ffffff !important;
}}
html[data-desktop-stick="true"] .todo-detail .recurrence-custom-panel {{
  background: rgba(255, 255, 255, 0.08) !important;
  border-color: rgba(255, 255, 255, 0.18) !important;
  color: #ffffff !important;
}}
html[data-desktop-stick="true"] .todo-detail .recurrence-freq-select,
html[data-desktop-stick="true"] .todo-detail .recurrence-interval-input {{
  background: rgba(20, 24, 34, 0.85) !important;
  color: #ffffff !important;
  border-color: rgba(255, 255, 255, 0.28) !important;
  color-scheme: dark !important;
}}
html[data-desktop-stick="true"] .todo-detail .recurrence-weekday-btn {{
  background: rgba(255, 255, 255, 0.14) !important;
  color: #ffffff !important;
  border-color: rgba(255, 255, 255, 0.26) !important;
}}
html[data-desktop-stick="true"] .todo-detail .recurrence-weekday-btn.active {{
  background: #2564cf !important;
  border-color: #7cc4ff !important;
  color: #ffffff !important;
}}
html[data-desktop-stick="true"] .task-hashtag-chip {{
  background: rgba(124, 196, 255, 0.22) !important;
  color: #9cd4ff !important;
}}
html[data-desktop-stick="true"] .todo-detail .detail-action-btn {{
  background: transparent !important;
  color: #ffffff !important;
}}
html[data-desktop-stick="true"] .todo-detail .detail-action-btn.active {{
  color: #7cc4ff !important;
}}
html[data-desktop-stick="true"] .todo-detail .detail-step-delete-btn {{
  background: transparent !important;
  color: rgba(255, 255, 255, 0.75) !important;
}}
html[data-desktop-stick="true"] .todo-detail .attachment-item {{
  background: rgba(255, 255, 255, 0.10) !important;
  border-color: rgba(255, 255, 255, 0.18) !important;
}}
html[data-desktop-stick="true"] .todo-detail .attachment-name {{
  color: #ffffff !important;
}}
html[data-desktop-stick="true"] .todo-detail .attachment-size {{
  color: rgba(255, 255, 255, 0.72) !important;
}}
html[data-desktop-stick="true"] .todo-detail .fui-Button {{
  color: #ffffff !important;
}}
html[data-desktop-stick="true"] .ai-chat-panel {{
  background: rgba(16, 20, 28, {detail_alpha:.2}) !important;
  color: #ffffff !important;
  border-color: rgba(124, 196, 255, 0.32) !important;
}}
html[data-desktop-stick="true"] .ai-chat-header {{
  background: rgba(255, 255, 255, 0.06) !important;
  border-bottom-color: rgba(255, 255, 255, 0.14) !important;
}}
html[data-desktop-stick="true"] .ai-chat-title,
html[data-desktop-stick="true"] .ai-header-icon-btn,
html[data-desktop-stick="true"] .ai-empty-title {{
  color: rgba(255, 255, 255, 0.92) !important;
}}
html[data-desktop-stick="true"] .ai-conv-select {{
  background: rgba(20, 26, 36, 0.9) !important;
  color: #ffffff !important;
  border-color: rgba(255, 255, 255, 0.24) !important;
}}
html[data-desktop-stick="true"] .ai-prompt-chip,
html[data-desktop-stick="true"] .ai-header-chip {{
  background: rgba(124, 196, 255, 0.16) !important;
  color: #d8edff !important;
  border-color: rgba(124, 196, 255, 0.32) !important;
}}
html[data-desktop-stick="true"] .ai-msg-bubble.assistant {{
  background: rgba(255, 255, 255, 0.10) !important;
  color: #ffffff !important;
  border-color: rgba(255, 255, 255, 0.16) !important;
}}
html[data-desktop-stick="true"] .ai-action-item,
html[data-desktop-stick="true"] .ai-confirm-card {{
  background: rgba(14, 18, 26, 0.82) !important;
  color: #ffffff !important;
  border-color: rgba(255, 255, 255, 0.20) !important;
}}
html[data-desktop-stick="true"] .ai-action-label,
html[data-desktop-stick="true"] .ai-confirm-title {{
  color: #ffffff !important;
}}
html[data-desktop-stick="true"] .ai-action-result {{
  color: rgba(255, 255, 255, 0.78) !important;
}}
html[data-desktop-stick="true"] .ai-action-item.status-undone {{
  background: rgba(255, 255, 255, 0.06) !important;
  border-color: rgba(255, 255, 255, 0.14) !important;
  opacity: 0.72 !important;
}}
html[data-desktop-stick="true"] .ai-undo-btn,
html[data-desktop-stick="true"] .ai-undo-all-btn {{
  background: rgba(124, 196, 255, 0.16) !important;
  color: #d8edff !important;
  border-color: rgba(124, 196, 255, 0.34) !important;
}}
html[data-desktop-stick="true"] .ai-undone-badge {{
  background: rgba(255, 255, 255, 0.14) !important;
  color: rgba(255, 255, 255, 0.78) !important;
}}
html[data-desktop-stick="true"] .ai-header-chip.ai-undo-header-btn {{
  background: rgba(255, 196, 102, 0.18) !important;
  color: #ffe2b3 !important;
  border-color: rgba(255, 196, 102, 0.38) !important;
}}
html[data-desktop-stick="true"] .ai-attach-btn {{
  background: rgba(255, 255, 255, 0.14) !important;
  color: #ffffff !important;
  border-color: rgba(255, 255, 255, 0.24) !important;
}}
html[data-desktop-stick="true"] .ai-attach-btn.is-recording-btn {{
  background: #d13438 !important;
  border-color: #ff8f8f !important;
  color: #ffffff !important;
}}
html[data-desktop-stick="true"] .ai-header-chip.active {{
  background: #2564cf !important;
  color: #ffffff !important;
  border-color: #7cc4ff !important;
}}
html[data-desktop-stick="true"] .ai-pending-images-bar,
html[data-desktop-stick="true"] .ai-pending-audio-chip {{
  background: rgba(16, 20, 28, 0.86) !important;
  color: #ffffff !important;
  border-color: rgba(255, 255, 255, 0.22) !important;
}}
#ms-todo-stick-hint {{
{hint_pos_css}
  background: rgba(0, 0, 0, 0.56);
  color: rgba(255, 255, 255, 0.92);
  border: 1px solid rgba(255, 255, 255, 0.18);
  opacity: 0.34;
}}
html[data-desktop-stick="true"]:hover #ms-todo-stick-hint {{
  opacity: 0.90;
}}
"#
        )
    } else {
        // Light desktop wallpaper -> airy light glass veil + deep charcoal text with white halo
        let tint_r = (255.0 - (255.0 - sample.r as f32) * 0.14).round() as u8;
        let tint_g = (255.0 - (255.0 - sample.g as f32) * 0.14).round() as u8;
        let tint_b = (255.0 - (255.0 - sample.b as f32) * 0.14).round() as u8;

        let main_alpha = ((level - 0.26).clamp(0.14, 0.76) + busy_boost).min(0.86);
        let side_alpha = (main_alpha + 0.14).min(0.92);
        let card_alpha = ((level - 0.08).clamp(0.42, 0.86) + busy_boost).min(0.92);
        let card_hover_alpha = (card_alpha + 0.08).min(0.96);
        let detail_alpha = (side_alpha + 0.06).min(0.96);

        format!(
            r#"
html[data-desktop-stick="true"],
html[data-desktop-stick="true"] body,
html[data-desktop-stick="true"] #root,
html[data-desktop-stick="true"] #root > div,
html[data-desktop-stick="true"] .fui-FluentProvider {{
  background: transparent !important;
  background-color: transparent !important;
}}
html[data-desktop-stick="true"] .todo-shell {{
  background: rgba({tint_r}, {tint_g}, {tint_b}, {main_alpha:.2}) !important;
  border: 1px solid rgba(18, 21, 28, 0.14) !important;
  border-radius: 12px !important;
  overflow: hidden !important;
  --todo-text-primary: #12151c;
  --todo-text-secondary: #3b404c;
  --todo-accent: #0f54c0;
  --todo-danger: #b51f15;
  --todo-border: rgba(18, 21, 28, 0.12);
  --todo-sidebar-bg: rgba({tint_r}, {tint_g}, {tint_b}, {side_alpha:.2});
  --todo-sidebar-hover: rgba(18, 21, 28, 0.07);
  --todo-sidebar-active: rgba(15, 84, 192, 0.14);
}}
html[data-desktop-stick="true"] .todo-sidebar {{
  background: rgba({tint_r}, {tint_g}, {tint_b}, {side_alpha:.2}) !important;
  border-right: 1px solid rgba(18, 21, 28, 0.12) !important;
  color: #12151c !important;
  backdrop-filter: blur(12px);
}}
html[data-desktop-stick="true"] .todo-sidebar *,
html[data-desktop-stick="true"] .todo-sidebar button {{
  color: #12151c;
  text-shadow: 0 1px 2px rgba(255, 255, 255, 0.78);
}}
html[data-desktop-stick="true"] .todo-main {{
  background: transparent !important;
}}
html[data-desktop-stick="true"] .todo-main-header,
html[data-desktop-stick="true"] .todo-list-title,
html[data-desktop-stick="true"] .todo-list-subtitle {{
  color: #12151c !important;
  text-shadow: 0 1px 3px rgba(255, 255, 255, 0.90) !important;
}}
html[data-desktop-stick="true"] .header-list-btn,
html[data-desktop-stick="true"] .completed-toggle {{
  background: rgba(255, 255, 255, 0.68) !important;
  color: #12151c !important;
  border: 1px solid rgba(18, 21, 28, 0.14) !important;
}}
html[data-desktop-stick="true"] .empty-state-hint {{
  background: rgba(255, 255, 255, 0.72) !important;
  color: #12151c !important;
  border: 1px solid rgba(18, 21, 28, 0.12) !important;
}}
html[data-desktop-stick="true"] .task-row {{
  background: rgba(255, 255, 255, {card_alpha:.2}) !important;
  border: 1px solid rgba(18, 21, 28, 0.12) !important;
  box-shadow: 0 1px 5px rgba(0, 0, 0, 0.08) !important;
  backdrop-filter: blur(10px);
}}
html[data-desktop-stick="true"] .task-row:hover {{
  background: rgba(255, 255, 255, {card_hover_alpha:.2}) !important;
}}
html[data-desktop-stick="true"] .task-row.selected {{
  background: rgba(232, 242, 255, {card_hover_alpha:.2}) !important;
  box-shadow: inset 0 0 0 1.5px #0f54c0 !important;
}}
html[data-desktop-stick="true"] .task-title {{
  color: #12151c !important;
  text-shadow: 0 1px 1px rgba(255, 255, 255, 0.65);
}}
html[data-desktop-stick="true"] .task-meta {{
  color: #3b404c !important;
}}
html[data-desktop-stick="true"] .add-task-box {{
  background: rgba(255, 255, 255, {card_hover_alpha:.2}) !important;
  border: 1px solid rgba(18, 21, 28, 0.18) !important;
  backdrop-filter: blur(12px);
}}
html[data-desktop-stick="true"] .add-task-input {{
  color: #12151c !important;
}}
html[data-desktop-stick="true"] .todo-detail,
html[data-desktop-stick="true"] .detail-topbar,
html[data-desktop-stick="true"] .detail-footer,
html[data-desktop-stick="true"] .ai-chat-panel {{
  background: rgba(250, 251, 253, {detail_alpha:.2}) !important;
  color: #12151c !important;
  backdrop-filter: blur(14px);
}}
#ms-todo-stick-hint {{
{hint_pos_css}
  background: rgba(255, 255, 255, 0.84);
  color: #12151c;
  border: 1px solid rgba(18, 21, 28, 0.15);
  opacity: 0.42;
}}
html[data-desktop-stick="true"]:hover #ms-todo-stick-hint {{
  opacity: 0.94;
}}
"#
        )
    };

    let tone_attr = if is_dark { "dark-bg" } else { "light-bg" };
    let hint_text = format!(
        "📌 已贴桌锁定 · {} 退出 · {}%",
        if hotkey_label.is_empty() {
            "托盘菜单"
        } else {
            hotkey_label
        },
        opacity
    );

    let css_json = serde_json::to_string(&css).unwrap_or_else(|_| "\"\"".to_string());
    let hint_json = serde_json::to_string(&hint_text).unwrap_or_else(|_| "\"\"".to_string());

    format!(
        r#"
(function () {{
  document.documentElement.setAttribute('data-desktop-stick', 'true');
  document.documentElement.setAttribute('data-stick-tone', '{tone_attr}');
  var styleEl = document.getElementById('ms-todo-desktop-stick-style');
  if (!styleEl) {{
    styleEl = document.createElement('style');
    styleEl.id = 'ms-todo-desktop-stick-style';
    document.head.appendChild(styleEl);
  }}
  styleEl.textContent = {css_json};

  var hintEl = document.getElementById('ms-todo-stick-hint');
  if (!hintEl) {{
    hintEl = document.createElement('div');
    hintEl.id = 'ms-todo-stick-hint';
    document.body.appendChild(hintEl);
  }}
  hintEl.textContent = {hint_json};
}})();
"#
    )
}

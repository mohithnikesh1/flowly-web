// The Flowly desktop app is a window around the website.
//
// 1. It never leaves Flowly's own pages. Any other page would get the same window, including the microphone access
//    the user gave Flowly. Inside the app the site has no links that leave it.
//    Note for later: turning on the Cloudflare bot check (TURNSTILE_SITE_KEY in config.js) loads a Cloudflare frame,
//    which this rule would block on Mac. That needs a frame-aware rule and a desktop sign-in test first.
// 2. The microphone is never granted silently. Without a handler, macOS's web view would grant it with no question,
//    so the app asks for "the usual prompt" for the microphone, leaves sound autoplay (Orion's spoken replies) to the
//    platform, and refuses everything else (Flowly needs nothing else).
use tauri::webview::{PermissionKind, PermissionResponse};

const APP_HOST: &str = "mohithnikesh1.github.io";
// The only pages of the site that load in the app (exact paths; query and hash are not part of the path).
const APP_PAGES: [&str; 4] = ["/flowly-web", "/flowly-web/", "/flowly-web/index.html", "/flowly-web/app.html"];

fn is_flowly(url: &tauri::Url) -> bool {
  if url.as_str() == "about:blank" {
    return true;
  }
  url.scheme() == "https"
    && url.host_str() == Some(APP_HOST)
    && url.port().is_none()
    && url.username().is_empty()
    && url.password().is_none()
    && APP_PAGES.contains(&url.path())
}

fn permission_for(kind: &PermissionKind) -> PermissionResponse {
  match kind {
    // The platform's normal question ("Allow microphone?"), never a silent yes.
    PermissionKind::Microphone => PermissionResponse::Default,
    // Orion's spoken replies play by themselves (autoplay). Leave that to the platform, as before.
    PermissionKind::Autoplay => PermissionResponse::Default,
    _ => PermissionResponse::Deny,
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(
      tauri::plugin::Builder::<tauri::Wry>::new("flowly-stay-on-site")
        .on_navigation(|_webview, url| {
          let allowed = is_flowly(url);
          // Only the decision is logged, never the address (sign-in links carry codes in it).
          log::info!("navigation {}", if allowed { "allowed" } else { "blocked" });
          allowed
        })
        .build(),
    )
    .on_permission_request(|_webview, kind| permission_for(&kind))
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}

#[cfg(test)]
mod tests {
  use super::{is_flowly, permission_for};
  use tauri::webview::{PermissionKind, PermissionResponse};

  fn ok(s: &str) -> bool {
    is_flowly(&tauri::Url::parse(s).unwrap())
  }

  #[test]
  fn flowly_pages_are_allowed() {
    for url in [
      "https://mohithnikesh1.github.io/flowly-web/",
      "https://mohithnikesh1.github.io/flowly-web",
      "https://mohithnikesh1.github.io/flowly-web/index.html",
      "https://mohithnikesh1.github.io/flowly-web/app.html",
      "https://mohithnikesh1.github.io/flowly-web/app.html?reset=1#type=recovery&access_token=x",
      "https://mohithnikesh1.github.io/flowly-web/app.html?upgraded=1",
      "HTTPS://MOHITHNIKESH1.GITHUB.IO/flowly-web/",
      "https://mohithnikesh1.github.io:443/flowly-web/",
      "about:blank",
    ] {
      assert!(ok(url), "should allow {url}");
    }
  }

  #[test]
  fn everything_else_is_blocked() {
    for url in [
      "https://mohithnikesh1.github.io/other-project/",
      "https://mohithnikesh1.github.io/flowly-web-evil/",
      "https://mohithnikesh1.github.io/flowly-web/../other-project/",
      "https://mohithnikesh1.github.io/flowly-web/%2e%2e/other-project/",
      "https://mohithnikesh1.github.io/flowly-web/..%2fother-project/",
      "https://mohithnikesh1.github.io/flowly-web/%2F..%2Fother/",
      "https://mohithnikesh1.github.io/flowly-web/preview.html",
      "https://mohithnikesh1.github.io/flowly-web/desktop/",
      "https://mohithnikesh1.github.io/FLOWLY-WEB/",
      "https://mohithnikesh1.github.io/",
      "https://mohithnikesh1.github.io./flowly-web/",
      "https://a@mohithnikesh1.github.io/flowly-web/",
      "https://mohithnikesh1.github.io@evil.com/flowly-web/",
      "http://mohithnikesh1.github.io/flowly-web/",
      "https://mohithnikesh1.github.io:8443/flowly-web/",
      "https://someone.github.io/flowly-web/",
      "https://mohithnikesh1.github.io.evil.com/flowly-web/",
      "https://github.com/mohithnikesh1/flowly-web/releases",
      "javascript:alert(1)",
      "data:text/html,hi",
      "about:srcdoc",
    ] {
      assert!(!ok(url), "should block {url}");
    }
  }

  #[test]
  fn only_the_microphone_may_ask() {
    assert!(matches!(permission_for(&PermissionKind::Microphone), PermissionResponse::Default));
    assert!(matches!(permission_for(&PermissionKind::Autoplay), PermissionResponse::Default));
    assert!(matches!(permission_for(&PermissionKind::Camera), PermissionResponse::Deny));
    assert!(matches!(permission_for(&PermissionKind::DisplayCapture), PermissionResponse::Deny));
    assert!(matches!(permission_for(&PermissionKind::Geolocation), PermissionResponse::Deny));
    assert!(matches!(permission_for(&PermissionKind::Notifications), PermissionResponse::Deny));
    assert!(matches!(permission_for(&PermissionKind::Other), PermissionResponse::Deny));
  }
}

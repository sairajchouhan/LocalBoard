use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObject, ProtocolObject};
use objc2::{define_class, msg_send, AnyThread};
use objc2_foundation::{NSBundle, NSError, NSObjectProtocol, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification,
    UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse,
    UNNotificationSettings, UNNotificationSound, UNUserNotificationCenter,
    UNUserNotificationCenterDelegate,
};
use std::ptr::NonNull;
use std::sync::{Mutex, OnceLock};
use tauri::AppHandle;

type ActionCallback = Box<dyn Fn(String) + Send + Sync + 'static>;

static ACTION_CALLBACK: OnceLock<Mutex<Option<ActionCallback>>> = OnceLock::new();
static DELEGATE_CELL: OnceLock<SendDelegate> = OnceLock::new();

struct SendDelegate(#[allow(dead_code)] Retained<LocalBoardNotificationDelegate>);
// SAFETY: `LocalBoardNotificationDelegate` is only set as `UNUserNotificationCenter`'s delegate
// and kept alive for the lifetime of the process; it holds no mutable Rust state.
unsafe impl Send for SendDelegate {}
unsafe impl Sync for SendDelegate {}

struct DelegateIvars;

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "LocalBoardNotificationDelegate"]
    #[ivars = DelegateIvars]
    struct LocalBoardNotificationDelegate;

    unsafe impl NSObjectProtocol for LocalBoardNotificationDelegate {}

    unsafe impl UNUserNotificationCenterDelegate for LocalBoardNotificationDelegate {
        /// Always show the banner, play the sound, and add to Notification Center even while
        /// LocalBoard is the frontmost window — so test notifications and live Jira updates pop
        /// out visibly instead of hiding silently in Notification Center.
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(
            &self,
            _center: &UNUserNotificationCenter,
            _notification: &UNNotification,
            completion_handler: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            let options = UNNotificationPresentationOptions::Banner
                | UNNotificationPresentationOptions::List
                | UNNotificationPresentationOptions::Sound;
            completion_handler.call((options,));
        }

        /// Forward clicks on delivered notifications back into Rust with the request identifier.
        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive_response(
            &self,
            _center: &UNUserNotificationCenter,
            response: &UNNotificationResponse,
            completion_handler: &DynBlock<dyn Fn()>,
        ) {
            let id = response
                .notification()
                .request()
                .identifier()
                .to_string();
            if let Some(lock) = ACTION_CALLBACK.get() {
                if let Ok(guard) = lock.lock() {
                    if let Some(cb) = guard.as_ref() {
                        cb(id);
                    }
                }
            }
            completion_handler.call(());
        }
    }
);

impl LocalBoardNotificationDelegate {
    fn new() -> Retained<Self> {
        let this = Self::alloc().set_ivars(DelegateIvars);
        unsafe { msg_send![super(this), init] }
    }
}

/// `UNUserNotificationCenter.currentNotificationCenter()` throws an ObjC exception when called
/// from an unbundled CLI binary (such as `cargo test` or raw `tauri dev` without a `.app` bundle).
pub fn is_bundled_app() -> bool {
    let bundle = NSBundle::mainBundle();
    let has_id = bundle.bundleIdentifier().is_some();
    let path = bundle.bundlePath().to_string();
    has_id && path.ends_with(".app")
}

/// Installs the `UNUserNotificationCenterDelegate` on the main thread and registers the click
/// callback. Also triggers an initial authorization request so macOS registers the app in
/// System Settings › Notifications.
pub fn init(_app: &AppHandle, on_click: impl Fn(String) + Send + Sync + 'static) {
    if !is_bundled_app() {
        return;
    }
    let cell = ACTION_CALLBACK.get_or_init(|| Mutex::new(None));
    if let Ok(mut guard) = cell.lock() {
        *guard = Some(Box::new(on_click));
    }

    let delegate = DELEGATE_CELL.get_or_init(|| SendDelegate(LocalBoardNotificationDelegate::new()));
    let center = UNUserNotificationCenter::currentNotificationCenter();
    let proto = ProtocolObject::from_ref(&*delegate.0);
    center.setDelegate(Some(proto));

    // Request authorization if not yet determined so banners & sound work immediately.
    let options = UNAuthorizationOptions::Alert
        | UNAuthorizationOptions::Sound
        | UNAuthorizationOptions::Badge;
    let block = RcBlock::new(|_granted: Bool, _err: *mut NSError| {});
    center.requestAuthorizationWithOptions_completionHandler(options, &block);
}

async fn authorization_status() -> UNAuthorizationStatus {
    let (tx, rx) = tokio::sync::oneshot::channel();
    {
        let tx = Mutex::new(Some(tx));
        let center = UNUserNotificationCenter::currentNotificationCenter();
        let block = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            let status = unsafe { settings.as_ref().authorizationStatus() };
            if let Ok(mut guard) = tx.lock() {
                if let Some(sender) = guard.take() {
                    let _ = sender.send(status);
                }
            }
        });
        center.getNotificationSettingsWithCompletionHandler(&block);
    }
    rx.await.unwrap_or(UNAuthorizationStatus::NotDetermined)
}

async fn request_authorization() -> Result<bool, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    {
        let tx = Mutex::new(Some(tx));
        let center = UNUserNotificationCenter::currentNotificationCenter();
        let options = UNAuthorizationOptions::Alert
            | UNAuthorizationOptions::Sound
            | UNAuthorizationOptions::Badge;
        let block = RcBlock::new(move |granted: Bool, err: *mut NSError| {
            let result = if let Some(err) = unsafe { err.as_ref() } {
                Err(err.localizedDescription().to_string())
            } else {
                Ok(granted.as_bool())
            };
            if let Ok(mut guard) = tx.lock() {
                if let Some(sender) = guard.take() {
                    let _ = sender.send(result);
                }
            }
        });
        center.requestAuthorizationWithOptions_completionHandler(options, &block);
    }
    rx.await
        .map_err(|_| "notification authorization request was cancelled".to_string())?
}

/// Posts a native macOS `UNUserNotificationCenter` notification with default sound and visible
/// banner presentation (even while the app is focused).
pub async fn show_notification(id: &str, title: &str, body: &str) -> Result<(), String> {
    if !is_bundled_app() {
        return Err("Notifications require running LocalBoard as a macOS .app bundle.".into());
    }

    let status = authorization_status().await;
    match status {
        UNAuthorizationStatus::Authorized
        | UNAuthorizationStatus::Provisional
        | UNAuthorizationStatus::Ephemeral => {}
        UNAuthorizationStatus::NotDetermined => {
            let granted = request_authorization().await?;
            if !granted {
                return Err(
                    "Notification permission was denied. Enable it in System Settings › Notifications."
                        .into(),
                );
            }
        }
        UNAuthorizationStatus::Denied => {
            return Err(
                "Notifications are disabled in System Settings › Notifications.".into(),
            );
        }
        _ => {}
    }

    let (tx, rx) = tokio::sync::oneshot::channel();
    {
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(title));
        if !body.is_empty() {
            content.setBody(&NSString::from_str(body));
        }
        content.setSound(Some(&UNNotificationSound::defaultSound()));

        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(id),
            &content,
            None,
        );

        let tx = Mutex::new(Some(tx));
        let center = UNUserNotificationCenter::currentNotificationCenter();
        let block = RcBlock::new(move |err: *mut NSError| {
            let result = if let Some(err) = unsafe { err.as_ref() } {
                Err(err.localizedDescription().to_string())
            } else {
                Ok(())
            };
            if let Ok(mut guard) = tx.lock() {
                if let Some(sender) = guard.take() {
                    let _ = sender.send(result);
                }
            }
        });
        center.addNotificationRequest_withCompletionHandler(&request, Some(&block));
    }
    rx.await
        .map_err(|_| "notification delivery was cancelled".to_string())?
}

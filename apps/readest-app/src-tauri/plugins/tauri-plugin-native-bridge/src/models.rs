use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthRequest {
    pub auth_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub callback_scheme: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub callback_url: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthResponse {
    pub redirect_url: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyURIRequest {
    pub uri: String,
    pub dst: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyURIResponse {
    pub success: bool,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderPdfCoverRequest {
    pub file_path: String,
    pub max_long_edge: u32,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderPdfCoverResponse {
    pub cover_base64: String,
    pub cover_mime: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveImageToGalleryRequest {
    /// Absolute path of the source image file on disk.
    pub src_path: String,
    /// Display name for the saved image, e.g. `image.png`.
    pub file_name: String,
    pub mime_type: String,
    /// Subfolder under the system Pictures collection. Defaults to `Readest`.
    pub album_name: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveImageToGalleryResponse {
    pub success: bool,
    /// MediaStore content URI of the saved image on success.
    pub uri: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UseBackgroundAudioRequest {
    pub enabled: bool,
}

/// Acquire/release the Android WifiManager MulticastLock so LocalSend
/// discovery announcements are delivered while the service runs.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MulticastLockRequest {
    pub acquire: bool,
}

/// Which piece of the OS selection UI to gate: "gesture" suppresses the
/// long-press text-selection gesture (iOS, instant highlight), "menu"
/// suppresses the floating selection toolbar (Android, #5427).
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetSelectionSuppressedRequest {
    pub target: String,
    pub suppressed: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallPackageRequest {
    pub path: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallPackageResponse {
    pub success: bool,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetSystemUIVisibilityRequest {
    pub visible: bool,
    pub dark_mode: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetSystemUIVisibilityResponse {
    pub success: bool,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GetStatusBarHeightResponse {
    pub height: u32,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GetSysFontsListResponse {
    pub fonts: HashMap<String, String>,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InterceptKeysRequest {
    pub volume_keys: Option<bool>,
    pub back_key: Option<bool>,
    pub page_turner_keys: Option<bool>,
    pub learn_mode: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockScreenOrientationRequest {
    pub orientation: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GetSystemColorSchemeResponse {
    pub color_scheme: String, // "light" or "dark"
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GetSafeAreaInsetsResponse {
    pub top: f64,
    pub bottom: f64,
    pub left: f64,
    pub right: f64,
    /// Radius (CSS px) of the rounded bottom screen corners; absent where the
    /// platform does not report it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bottom_corner_radius: Option<f64>,
    /// Whether the device is an iPhone Duo (foldable); absent off iOS.
    #[serde(
        rename = "isIPhoneDuo",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub is_iphone_duo: Option<bool>,
    /// iOS: whether the root view controller currently hides the status bar.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status_bar_hidden: Option<bool>,
    /// iPhone Duo: hinge status and folding region; absent elsewhere.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fold: Option<FoldState>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoldState {
    /// `closed`, `partial`, `open` or `unknown`.
    pub status: String,
    /// Whether the folding region currently divides the display.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub region_active: Option<bool>,
    /// The folding region in window points (CSS px).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub region: Option<FoldRegion>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct FoldRegion {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GetScreenBrightnessResponse {
    pub brightness: f64,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetScreenWakeLockRequest {
    pub enabled: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetScreenBrightnessRequest {
    pub brightness: f64, // 0.0 to 1.0
    pub persist: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetScreenBrightnessResponse {
    pub success: bool,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HasAmbientLightSensorResponse {
    pub available: bool,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AmbientLightUpdatesResponse {
    pub success: bool,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GetExternalSDCardPathResponse {
    pub path: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestManageStoragePermissionResponse {
    pub manage_storage: String, // "granted", "denied", or "prompt"
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenExternalUrlRequest {
    pub url: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenExternalUrlResponse {
    pub success: bool,
    pub error: Option<String>,
}

/// Hand a word off to the platform's native dictionary surface.
///
/// On iOS this presents `UIReferenceLibraryViewController` modally
/// (the same UI Apple uses for `Look Up` in UIKit text views). On
/// Android it dispatches `ACTION_PROCESS_TEXT` so any installed
/// dictionary app (ColorDict, GoldenDict, 欧路, etc.) can handle the
/// word; we don't bind to a specific package so users can stick with
/// their preferred dictionary. Desktop platforms return
/// `UnsupportedPlatformError` — macOS goes through a separate native
/// command in `src/macos/system_dictionary.rs` that uses the AppKit
/// HUD surface, which doesn't exist on iOS/Android.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShowLookupPopoverRequest {
    pub word: String,
    /// iOS only. Omitted by older clients to keep the compact presentation.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub full_screen: Option<bool>,
}

/// Android: an app that handles `ACTION_PROCESS_TEXT`, for the lookup app picker.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LookupApp {
    pub package_name: String,
    pub class_name: String,
    pub label: String,
    pub selected: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GetLookupAppsResponse {
    pub apps: Vec<LookupApp>,
}

/// Android: the app lookups go to; both fields omitted clears the choice.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetLookupAppRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub package_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub class_name: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShowLookupPopoverResponse {
    pub success: bool,
    /// `unavailable` is set on Android when no app responded to the
    /// `ACTION_PROCESS_TEXT` intent (i.e. the user has no dictionary
    /// installed). The TS layer can surface a "no dictionary app"
    /// hint without us having to push a localized string from
    /// native code.
    pub unavailable: Option<bool>,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectDirectoryResponse {
    pub cancelled: Option<bool>,
    pub uri: Option<String>,
    pub path: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListDirectoryFilesRequest {
    pub uri: String,
    pub extensions: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_depth: Option<i32>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryFileEntry {
    pub uri: String,
    pub name: String,
    pub relative_dir: String,
    pub size: u64,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct ListDirectoryFilesResponse {
    pub files: Vec<DirectoryFileEntry>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GetStorefrontRegionCodeResponse {
    pub region_code: Option<String>,
    pub error: Option<String>,
}

// ── Sync passphrase keychain ────────────────────────────────────────────
//
// Persist the sync passphrase across app launches via the OS keychain
// so native users don't re-enter it every session. The replica-sync
// CryptoSession (TS side) reads/writes via these commands; web users
// keep using the in-memory ephemeral store.

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetSyncPassphraseRequest {
    pub passphrase: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPassphraseResponse {
    pub success: bool,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GetSyncPassphraseResponse {
    /// Present iff a passphrase is stored. Absent (and `error: None`)
    /// means "no entry on this device" — caller should prompt.
    pub passphrase: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncKeychainAvailableResponse {
    pub available: bool,
    pub error: Option<String>,
}

// ── Keyed secure key-value store ─────────────────────────────────────────
//
// A generic, keyed secret store over the same OS keychain backends as the
// sync passphrase above, so secrets that aren't the single sync passphrase
// (the Google Drive OAuth token set, and any future cloud provider's refresh
// token) get the same cross-launch persistence without each needing its own
// native command.

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetSecureItemRequest {
    pub key: String,
    pub value: String,
    /// When true, the item is stored device-bound (iOS: ThisDeviceOnly
    /// accessibility) so it does not migrate to another device (#7558).
    /// Absent for existing callers, which keep the default storage.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_bound: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GetSecureItemRequest {
    pub key: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecureItemResponse {
    pub success: bool,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GetSecureItemResponse {
    /// Present iff an item is stored under the key. Absent (and `error: None`)
    /// means "no entry on this device".
    pub value: Option<String>,
    pub error: Option<String>,
}

/// Result of a deep e-ink full screen refresh. `success: false` means no
/// known e-ink controller responded on this device (e.g. a non-e-ink
/// Android phone) — not a hard error.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RefreshEinkScreenResponse {
    pub success: bool,
    pub error: Option<String>,
}

/// Capability probe for a deep e-ink full refresh. `supported: false` means no
/// known vendor mechanism is present on this device (e.g. a non-e-ink Android
/// phone, or a panel we cannot drive), so the UI should not offer the option.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EinkRefreshSupportedResponse {
    pub supported: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookshelfWidgetBook {
    pub hash: String,
    pub title: String,
    pub author: String,
    pub percent: u8,
    pub show_progress: bool,
    pub cover_path: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookshelfWidgetTts {
    pub active: bool,
    pub playing: bool,
}

/// Tiles whose thumbnail could not be written, so the caller can retry them.
#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct UpdateBookshelfWidgetResponse {
    pub failed: u32,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateBookshelfWidgetRequest {
    pub app_widget_id: i32,
    /// The shelf the widget asked for; native shows a placeholder until they match.
    pub shelf_id: String,
    /// Grid tiles in display order.
    pub items: Vec<BookshelfWidgetItem>,
    pub section_title: String,
    pub empty_title: String,
    #[serde(default)]
    pub tts: Option<BookshelfWidgetTts>,
}

/// One grid tile: a book, or a group of books (a mosaic of their covers).
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum BookshelfWidgetItem {
    Book(BookshelfWidgetBook),
    Group(BookshelfWidgetGroupTile),
}

/// A group tile (e.g. groupBy="series", value="Foundation") with up to 4
/// member-book cover paths for native to composite into a mosaic.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookshelfWidgetGroupTile {
    pub id: String,
    pub group_by: String,
    pub value: String,
    pub cover_paths: Vec<String>,
}

/// A placed widget, as chosen in its native configure screen.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookshelfWidgetInstance {
    pub app_widget_id: i32,
    pub shelf_id: String,
    pub grid_rows: i32,
    pub grid_columns: i32,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GetBookshelfWidgetInstancesResponse {
    pub instances: Vec<BookshelfWidgetInstance>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookshelfWidgetCatalogShelf {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookshelfWidgetCatalogLabels {
    pub title: String,
    pub rows: String,
    pub columns: String,
    pub show_titles: String,
    pub show_shelf_name: String,
    pub header_size: String,
    pub show_tts_bar: String,
    pub cancel: String,
    pub save: String,
    pub edit: String,
    pub open_app: String,
}

/// What the native configure screen offers, translated by the app.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookshelfWidgetCatalog {
    pub shelves: Vec<BookshelfWidgetCatalogShelf>,
    pub labels: BookshelfWidgetCatalogLabels,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateReadingWidgetRequest {
    pub app_widget_id: i32,
    /// Empty means "nothing currently reading".
    #[serde(default)]
    pub hash: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub percent: u8,
    #[serde(default)]
    pub cover_path: String,
    /// The text stats to show in order, already localized by JS.
    #[serde(default)]
    pub stats: Vec<String>,
    #[serde(default)]
    pub header_text: String,
    pub empty_title: String,
    #[serde(default)]
    pub is_eink: bool,
    #[serde(default)]
    pub tts: Option<BookshelfWidgetTts>,
}

/// The cover, if any, that could not be written, so the caller can retry.
#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct UpdateReadingWidgetResponse {
    pub failed: u32,
}

fn default_true() -> bool {
    true
}

/// One placed widget instance's display toggles.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingWidgetInstanceSettings {
    pub app_widget_id: i32,
    #[serde(default)]
    pub show_time_left: bool,
    #[serde(default = "default_true")]
    pub show_page_count: bool,
    #[serde(default)]
    pub show_pages_remaining: bool,
    #[serde(default = "default_true")]
    pub show_header: bool,
    #[serde(default = "default_true")]
    pub show_percent: bool,
    #[serde(default)]
    pub reference_pages: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingWidgetCatalogLabels {
    pub title: String,
    pub show_header: String,
    pub header_size: String,
    pub show_tts_bar: String,
    pub reference_pages: String,
    pub show_percent: String,
    pub show_time_left: String,
    pub show_page_count: String,
    pub show_pages_remaining: String,
    pub text_size: String,
    pub cancel: String,
    pub save: String,
}

/// What the native configure screen shows, translated by the app.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingWidgetCatalog {
    pub labels: ReadingWidgetCatalogLabels,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GetReadingWidgetInstancesResponse {
    pub instances: Vec<ReadingWidgetInstanceSettings>,
}

/// Region of the webview to snapshot for the mesh page-curl (#555),
/// in CSS pixels of the webview viewport (origin top-left). The native
/// side applies the screen scale factor.
#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureWebviewRegionRequest {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Mobile-side response: Swift/Kotlin can only resolve JSON, so the
/// PNG crosses the plugin boundary base64-encoded; `mobile.rs` decodes
/// it back to bytes so the JS-facing command stays binary.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureWebviewRegionResponse {
    pub data: String,
}

/// Token for the native cover layer put up by `cover_webview_region`
/// (#6106): the two-column page curl freezes the on-screen pixels of the
/// incoming column behind it while the column is captured underneath.
#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverWebviewRegionResponse {
    pub token: u32,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UncoverWebviewRegionRequest {
    pub token: u32,
}

/// iCloud ubiquity-container probe result. `documents_path` is the absolute
/// path of the container's Documents folder (created on first probe);
/// `available: false` covers no-iCloud-session, missing entitlement, and
/// unsupported platforms alike.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ICloudContainerStatusResponse {
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub documents_path: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ICloudEnsureDownloadedRequest {
    /// Absolute path inside the ubiquity container.
    pub path: String,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ICloudEnsureDownloadedResponse {
    /// "ready" | "notFound" | "timeout"
    pub status: String,
}

/// Android: whether AnkiDroid is installed and Readest may use its provider (#789).
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiStatusResponse {
    pub installed: bool,
    pub granted: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiPermissionResponse {
    pub granted: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiDeck {
    pub id: i64,
    pub name: String,
}

/// `error` is "permission" or "not_ready" when AnkiDroid can't be read.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiListDecksResponse {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decks: Option<Vec<AnkiDeck>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// A note type in the collection and its field names (#7849).
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiNoteTypeInfo {
    pub id: i64,
    pub name: String,
    pub fields: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiListNoteTypesResponse {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note_types: Option<Vec<AnkiNoteTypeInfo>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiReadDeckRequest {
    /// A deck and its subdecks.
    pub deck_ids: Vec<i64>,
    pub with_cards: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiNoteRow {
    pub id: i64,
    /// The note's note type.
    pub mid: i64,
    pub fields: Vec<String>,
    pub tags: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiCardRow {
    pub note_id: i64,
    pub card_type: i32,
    pub interval: i64,
}

/// `cards` is omitted on AnkiDroid older than 2.24, which has no cards query.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiReadDeckResponse {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<Vec<AnkiNoteRow>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cards: Option<Vec<AnkiCardRow>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiOutgoingNote {
    pub fields: Vec<String>,
    pub tags: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiAddNotesRequest {
    pub deck_name: String,
    /// A card profile's note type (#7849), whose fields the notes carry in its
    /// order; Readest's own note type when absent.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_id: Option<i64>,
    pub notes: Vec<AnkiOutgoingNote>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiAddNotesResponse {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub added: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiTagUpdate {
    pub id: i64,
    pub tags: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiUpdateTagsRequest {
    pub notes: Vec<AnkiTagUpdate>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiUpdateTagsResponse {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Whether the Readest note type still lacks its audio fields or template (#7729).
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiNoteTypeResponse {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outdated: Option<bool>,
    /// The Readest note type's id and field names; omitted before Sync created it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fields: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiNoteFill {
    pub id: i64,
    pub word: String,
    pub language: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiUpgradeNoteTypeRequest {
    pub notes: Vec<AnkiNoteFill>,
}

/// A dictionary entry for a note's empty entry field (#7728, #7849).
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiEntry {
    pub id: i64,
    /// The index of the note's entry field.
    pub field: i64,
    pub entry: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiSetEntriesRequest {
    pub notes: Vec<AnkiEntry>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnDeviceLlmStatusResponse {
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// Tokens per session, shared by instructions, prompt and reply.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_size: Option<u32>,
    /// Base language codes the model supports, e.g. `en`, `zh`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub languages: Option<Vec<String>>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnDeviceLlmGenerateRequest {
    pub request_id: String,
    pub instructions: String,
    pub prompt: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub temperature: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_tokens: Option<u32>,
    /// A reply shape declared in OnDeviceLLM.swift (`xray`), for guided generation.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnDeviceLlmGenerateResponse {
    pub text: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnDeviceLlmCancelRequest {
    pub request_id: String,
}

#[cfg(test)]
mod tests {
    use super::InterceptKeysRequest;
    use serde_json::{json, Value};

    // The JS payload is deserialized here and re-serialized for the Android and
    // iOS plugins, so a field missing from the struct never reaches them.
    #[test]
    fn intercept_keys_request_forwards_every_field_to_the_mobile_plugins() {
        let payload = json!({
            "volumeKeys": true,
            "backKey": false,
            "pageTurnerKeys": true,
            "learnMode": false,
        });
        let request: InterceptKeysRequest = serde_json::from_value(payload.clone()).unwrap();
        assert_eq!(serde_json::to_value(request).unwrap(), payload);
    }

    #[test]
    fn intercept_keys_request_leaves_unset_fields_null() {
        let request: InterceptKeysRequest =
            serde_json::from_value(json!({ "learnMode": true })).unwrap();
        let forwarded = serde_json::to_value(request).unwrap();
        assert_eq!(forwarded["learnMode"], Value::Bool(true));
        assert_eq!(forwarded["pageTurnerKeys"], Value::Null);
        assert_eq!(forwarded["volumeKeys"], Value::Null);
    }
}

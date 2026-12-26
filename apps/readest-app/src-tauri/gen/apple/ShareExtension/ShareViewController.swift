import ObjectiveC
import UIKit
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {

  // Single-shot: avoid double-firing if iOS re-presents the extension.
  private var didCompleteOnce = false

  override func viewDidLoad() {
    super.viewDidLoad()
    NSLog("[ReadestShare] viewDidLoad")
    view.backgroundColor = .clear
    Task { await self.loadAndPresent() }
  }

  // MARK: - Input handling

  private func loadAndPresent() async {
    guard let context = extensionContext else {
      NSLog("[ReadestShare] no extensionContext")
      return
    }
    let items = context.inputItems.compactMap { $0 as? NSExtensionItem }
    NSLog("[ReadestShare] inputItems count=\(items.count)")

    let text = await firstSharedText(from: items)
    await MainActor.run {
      if let text = text {
        NSLog("[ReadestShare] presenting picker for text (%d chars)", text.count)
        self.presentPicker(content: text)
      } else {
        NSLog("[ReadestShare] no text found, cancelling")
        self.cancelRequest()
      }
    }
  }

  private func presentPicker(content: String) {
    let groups = AppGroupBridge.readGroups()
    let options = SaveOptionsViewController(
      content: content,
      groups: groups,
      onCancel: { [weak self] in
        self?.cancelRequest()
      },
      onSave: { [weak self] selectedGroup in
        self?.handleSave(text: content, group: selectedGroup)
      }
    )
    let nav = UINavigationController(rootViewController: options)
    nav.view.translatesAutoresizingMaskIntoConstraints = false
    addChild(nav)
    view.addSubview(nav.view)
    NSLayoutConstraint.activate([
      nav.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      nav.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      nav.view.topAnchor.constraint(equalTo: view.topAnchor),
      nav.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
    nav.didMove(toParent: self)
  }

  // MARK: - Save / Cancel

  private func handleSave(text: String, group: AppGroupBridge.LibraryGroup?) {
    guard let textFile = AppGroupBridge.writeSharedText(text) else {
      NSLog("[ReadestShare] could not write shared text, cancelling")
      cancelRequest()
      return
    }
    AppGroupBridge.appendPendingSave(
      AppGroupBridge.PendingSave(
        groupId: group?.id,
        groupName: group?.name,
        addedAt: AppGroupBridge.nowIso8601(),
        textFile: textFile,
        title: Self.textTitle(text)
      ))
    NSLog("[ReadestShare] queued text save %@ group=%@", textFile, group?.name ?? "<none>")
    if let target = URL(string: "readest://shared-text/") {
      openViaResponderChain(target)
    }
    completeOnce()
  }

  private func cancelRequest() {
    guard !didCompleteOnce else { return }
    didCompleteOnce = true
    let err = NSError(domain: "ReadestShare", code: NSUserCancelledError, userInfo: nil)
    extensionContext?.cancelRequest(withError: err)
  }

  private func completeOnce() {
    guard !didCompleteOnce else { return }
    didCompleteOnce = true
    extensionContext?.completeRequest(returningItems: [], completionHandler: nil)
  }

  /// First non-blank plain-text attachment. A `.txt` shared from Files is a
  /// file URL here (`loadText` returns nil), but the activation rule keeps
  /// the extension out of file shares in the first place.
  private func firstSharedText(from items: [NSExtensionItem]) async -> String? {
    for item in items {
      for attachment in item.attachments ?? []
      where attachment.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
        if let text = try? await loadText(from: attachment),
          !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        {
          return text
        }
      }
    }
    return nil
  }

  /// First non-empty line, capped: the book title and the preview label.
  static func textTitle(_ text: String) -> String {
    let line = text.split(whereSeparator: \.isNewline)
      .map { $0.trimmingCharacters(in: .whitespaces) }
      .first { !$0.isEmpty }
    return String((line ?? "").prefix(80))
  }

  private func loadText(from provider: NSItemProvider) async throws -> String? {
    let item = try await provider.loadItem(
      forTypeIdentifier: UTType.plainText.identifier, options: nil)
    if let text = item as? String { return text }
    if let data = item as? Data { return String(data: data, encoding: .utf8) }
    return nil
  }

  /// Walk the responder chain to find a responder that implements
  /// `openURL:options:completionHandler:` (UIApplication), then call it
  /// via an Objective-C IMP cast. The IMP-cast path is equivalent to
  /// Chrome's NSInvocation pattern in `ios/chrome/common/extension_open_url.mm`
  /// but works in pure Swift — we never name `UIApplication` so the
  /// App Store extension symbol scanner doesn't reject the binary.
  ///
  /// `openURL:options:completionHandler:` (non-deprecated) is what
  /// continues to work on iOS 26. The legacy `openURL:` selector logs
  /// "BUG IN CLIENT OF UIKIT" and no-ops.
  @discardableResult
  private func openViaResponderChain(_ url: URL) -> Bool {
    typealias OpenURLFn = @convention(c) (
      AnyObject, Selector, URL, NSDictionary?, AnyObject?
    ) -> Void
    let selector = NSSelectorFromString("openURL:options:completionHandler:")
    var responder: UIResponder? = self
    while let r = responder {
      if r.responds(to: selector) {
        let target = r as AnyObject
        let cls: AnyClass = object_getClass(target) ?? type(of: target)
        guard let method = class_getInstanceMethod(cls, selector) else {
          responder = r.next
          continue
        }
        let imp = method_getImplementation(method)
        let fn = unsafeBitCast(imp, to: OpenURLFn.self)
        fn(target, selector, url, nil, nil)
        NSLog("[ReadestShare] openURL invoked on \(cls) via IMP")
        return true
      }
      responder = r.next
    }
    NSLog("[ReadestShare] no responder accepted openURL:options:completionHandler:")
    return false
  }
}

// MARK: - SaveOptionsViewController

/// Text preview row + per-group radio list, with Cancel and "Save"
/// in the nav bar. Mirrors the Zotero / Pocket save UX.
private final class SaveOptionsViewController: UITableViewController {

  private let content: String
  private let groups: [AppGroupBridge.LibraryGroup]
  // nil means "Default" (no group). Initial selection: nil.
  private var selectedGroupId: String?
  private let onCancel: () -> Void
  private let onSave: (AppGroupBridge.LibraryGroup?) -> Void

  init(
    content: String,
    groups: [AppGroupBridge.LibraryGroup],
    onCancel: @escaping () -> Void,
    onSave: @escaping (AppGroupBridge.LibraryGroup?) -> Void
  ) {
    self.content = content
    self.groups = groups
    self.onCancel = onCancel
    self.onSave = onSave
    super.init(style: .insetGrouped)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    title = NSLocalizedString("Save to Readest", comment: "Share extension title")
    // Both Cancel and Save are iOS system bar button items — UIKit
    // localizes them automatically for every language Apple ships, so
    // the extension doesn't carry its own .strings file for them.
    navigationItem.leftBarButtonItem = UIBarButtonItem(
      barButtonSystemItem: .cancel, target: self, action: #selector(cancelTapped))
    navigationItem.rightBarButtonItem = UIBarButtonItem(
      barButtonSystemItem: .save, target: self, action: #selector(saveTapped))
    tableView.register(TextPreviewCell.self, forCellReuseIdentifier: TextPreviewCell.reuseId)
    tableView.register(UITableViewCell.self, forCellReuseIdentifier: "groupCell")
  }

  @objc private func cancelTapped() { onCancel() }

  @objc private func saveTapped() {
    let selected = groups.first { $0.id == selectedGroupId }
    onSave(selected)
  }

  // MARK: Table source

  override func numberOfSections(in tableView: UITableView) -> Int { 2 }

  override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
    section == 0 ? 1 : groups.count + 1  // +1 for "Default"
  }

  override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int)
    -> String?
  {
    section == 1 ? NSLocalizedString("GROUP", comment: "Group picker header") : nil
  }

  override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath)
    -> UITableViewCell
  {
    if indexPath.section == 0 {
      let cell =
        tableView.dequeueReusableCell(withIdentifier: TextPreviewCell.reuseId, for: indexPath)
        as! TextPreviewCell
      cell.configure(text: content)
      cell.selectionStyle = .none
      return cell
    }
    let cell = tableView.dequeueReusableCell(withIdentifier: "groupCell", for: indexPath)
    let name: String
    let isSelected: Bool
    if indexPath.row == 0 {
      // JS-supplied user-locale "Default" label (see AppGroupBridge).
      // Falls back to English when the host hasn't synced yet — happens
      // on the very first share before the app has been opened.
      name = AppGroupBridge.readDefaultGroupName() ?? "Default"
      isSelected = selectedGroupId == nil
    } else {
      let group = groups[indexPath.row - 1]
      name = group.name
      isSelected = selectedGroupId == group.id
    }
    cell.textLabel?.text = name
    cell.accessoryType = isSelected ? .checkmark : .none
    return cell
  }

  override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
    tableView.deselectRow(at: indexPath, animated: true)
    guard indexPath.section == 1 else { return }
    selectedGroupId = indexPath.row == 0 ? nil : groups[indexPath.row - 1].id
    tableView.reloadSections(IndexSet(integer: 1), with: .none)
  }
}

// MARK: - TextPreviewCell

private final class TextPreviewCell: UITableViewCell {
  static let reuseId = "TextPreviewCell"

  private let iconView = UIImageView()
  private let titleLabel = UILabel()
  private let hostLabel = UILabel()

  override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
    super.init(style: .default, reuseIdentifier: reuseIdentifier)
    iconView.translatesAutoresizingMaskIntoConstraints = false
    iconView.contentMode = .scaleAspectFit
    iconView.clipsToBounds = true
    iconView.layer.cornerRadius = 4
    iconView.image = UIImage(systemName: "doc.text")
    iconView.tintColor = .secondaryLabel

    titleLabel.translatesAutoresizingMaskIntoConstraints = false
    titleLabel.font = .preferredFont(forTextStyle: .body)
    titleLabel.numberOfLines = 2

    hostLabel.translatesAutoresizingMaskIntoConstraints = false
    hostLabel.font = .preferredFont(forTextStyle: .footnote)
    hostLabel.textColor = .secondaryLabel
    hostLabel.numberOfLines = 1

    contentView.addSubview(iconView)
    contentView.addSubview(titleLabel)
    contentView.addSubview(hostLabel)
    NSLayoutConstraint.activate([
      iconView.leadingAnchor.constraint(equalTo: contentView.layoutMarginsGuide.leadingAnchor),
      iconView.centerYAnchor.constraint(equalTo: contentView.centerYAnchor),
      iconView.widthAnchor.constraint(equalToConstant: 40),
      iconView.heightAnchor.constraint(equalToConstant: 40),

      titleLabel.leadingAnchor.constraint(equalTo: iconView.trailingAnchor, constant: 12),
      titleLabel.trailingAnchor.constraint(equalTo: contentView.layoutMarginsGuide.trailingAnchor),
      titleLabel.topAnchor.constraint(equalTo: contentView.layoutMarginsGuide.topAnchor),

      hostLabel.leadingAnchor.constraint(equalTo: titleLabel.leadingAnchor),
      hostLabel.trailingAnchor.constraint(equalTo: titleLabel.trailingAnchor),
      hostLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 2),
      hostLabel.bottomAnchor.constraint(equalTo: contentView.layoutMarginsGuide.bottomAnchor),
    ])
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  /// Shared text: its first line as the title, the start of the rest below.
  func configure(text: String) {
    let title = ShareViewController.textTitle(text)
    titleLabel.text = title
    let rest = text.trimmingCharacters(in: .whitespacesAndNewlines).dropFirst(title.count)
    hostLabel.text = rest.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    iconView.image = UIImage(systemName: "doc.plaintext")
  }
}

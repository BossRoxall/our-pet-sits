// The only part of the app that sees the Photos library, and it can only look.
//
// It also says whether the PetSits folder is in iCloud Drive, and has macOS fetch files that aren't here.
//
// It reads one JSON object from each line of its input and answers with one on its output. Pictures
// go into a file that the app named, never through the pipe. There is no request here that adds,
// changes or removes anything in Photos, and test/unit/photos-helper.test.ts keeps it that way.
//
// When its input ends, so does it: it never outlives the app.
import AppKit
import AVFoundation
import Foundation
import Photos

setvbuf(stdout, nil, _IOLBF, 0)
let outLock = NSLock()
func say(_ o: [String: Any]) {
  guard let d = try? JSONSerialization.data(withJSONObject: o), let s = String(data: d, encoding: .utf8) else { return }
  outLock.lock()
  print(s)
  outLock.unlock()
}

func word(_ s: PHAuthorizationStatus) -> String {
  switch s {
  case .authorized: return "yes"
  case .denied: return "no"
  case .restricted: return "restricted"
  case .limited: return "some"
  case .notDetermined: return "ask"
  @unknown default: return "no"
  }
}

func problem(_ e: Error?) -> String {
  guard let e = e as NSError? else { return "failed" }
  if e.domain == NSURLErrorDomain { return "offline" }
  if e.domain == PHPhotosErrorDomain {
    switch e.code {
    case PHPhotosError.networkAccessRequired.rawValue, PHPhotosError.networkError.rawValue: return "offline"
    case PHPhotosError.accessUserDenied.rawValue, PHPhotosError.accessRestricted.rawValue: return "denied"
    case PHPhotosError.userCancelled.rawValue: return "cancelled"
    case PHPhotosError.libraryVolumeOffline.rawValue: return "drive"
    default: break
    }
  }
  return "failed"
}

final class Work {
  let lock = NSLock()
  var stop: [Int: () -> Void] = [:]
  func began(_ n: Int, _ s: @escaping () -> Void) { lock.lock(); stop[n] = s; lock.unlock() }
  func ended(_ n: Int) { lock.lock(); stop[n] = nil; lock.unlock() }
  func cancel(_ n: Int) { lock.lock(); let s = stop.removeValue(forKey: n); lock.unlock(); s?() }
}
let work = Work()
let slow = DispatchQueue(label: "list", qos: .utility)

func asset(_ id: String) -> PHAsset? { PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject }

/// The file as the camera made it, or the edited one if that is what was asked for.
func resource(_ a: PHAsset, edited: Bool) -> PHAssetResource? {
  let all = PHAssetResource.assetResources(for: a)
  let kinds: [PHAssetResourceType] =
    a.mediaType == .video ? (edited ? [.fullSizeVideo, .video] : [.video]) : (edited ? [.fullSizePhoto, .photo] : [.photo])
  for k in kinds { if let r = all.first(where: { $0.type == k }) { return r } }
  return all.first
}

/// Everything taken between two moments, in lots of 200, with the identifiers that other Macs share.
func list(_ n: Int, _ from: Double, _ to: Double) {
  let o = PHFetchOptions()
  o.predicate = NSPredicate(
    format: "creationDate >= %@ AND creationDate <= %@", Date(timeIntervalSince1970: from) as NSDate,
    Date(timeIntervalSince1970: to) as NSDate)
  o.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: true)]
  let found = PHAsset.fetchAssets(with: o)
  var going = true
  let lock = NSLock()
  work.began(n) { lock.lock(); going = false; lock.unlock() }
  var at = 0
  while at < found.count {
    lock.lock(); let on = going; lock.unlock()
    if !on { return say(["n": n, "error": "cancelled"]) }
    autoreleasepool {
      let some = found.objects(at: IndexSet(integersIn: at..<min(at + 200, found.count)))
      let cloud = PHPhotoLibrary.shared().cloudIdentifierMappings(forLocalIdentifiers: some.map(\.localIdentifier))
      say(["n": n, "of": found.count, "items": some.filter { $0.mediaType == .image || $0.mediaType == .video }.map { a -> [String: Any] in
        var x: [String: Any] = [
          "id": a.localIdentifier, "kind": a.mediaType == .video ? "video" : "photo",
          "size": [a.pixelWidth, a.pixelHeight], "edited": a.hasAdjustments,
          "live": a.mediaSubtypes.contains(.photoLive),
        ]
        if let r = resource(a, edited: false) {
          // Apple says this is never missing, and it sometimes is.
          let name: String? = r.originalFilename
          if let name { x["name"] = name }
          // Before any cropping. The family's files are the edited ones, and may be older than the last edit.
          if r.pixelWidth > 0 && (r.pixelWidth != a.pixelWidth || r.pixelHeight != a.pixelHeight) {
            x["before"] = [r.pixelWidth, r.pixelHeight]
          }
        }
        if let d = a.creationDate { x["taken"] = d.timeIntervalSince1970 }
        if let l = a.location { x["at"] = [l.coordinate.latitude, l.coordinate.longitude] }
        if case .success(let c)? = cloud[a.localIdentifier] { x["cloud"] = c.stringValue }
        return x
      }])
    }
    at += 200
  }
  work.ended(n)
  say(["n": n, "done": true, "of": found.count])
}

/// From the identifiers that every Mac shares to the ones this Mac uses. `missing` is those Photos says it has no
/// item for. Any other failure is no answer at all.
func here(_ n: Int, _ cloud: [String]) {
  var out: [String: String] = [:]
  var several: [String] = []
  var missing: [String] = []
  let ids = cloud.map { PHCloudIdentifier(stringValue: $0) }
  for (c, r) in PHPhotoLibrary.shared().localIdentifierMappings(for: ids) {
    switch r {
    case .success(let id): out[c.stringValue] = id
    case .failure(let e):
      let e = e as NSError
      guard e.domain == PHPhotosErrorDomain else { continue }
      if e.code == PHPhotosError.multipleIdentifiersFound.rawValue { several.append(c.stringValue) }
      if e.code == PHPhotosError.identifierNotFound.rawValue { missing.append(c.stringValue) }
    }
  }
  say(["n": n, "done": true, "ids": out, "several": several, "missing": missing])
}

func small(_ n: Int, _ id: String, _ edge: Double, _ to: String, _ net: Bool) {
  guard let a = asset(id) else { return say(["n": n, "error": "gone"]) }
  let o = PHImageRequestOptions()
  o.deliveryMode = .highQualityFormat
  o.resizeMode = .exact
  o.version = .current
  o.isNetworkAccessAllowed = net
  o.progressHandler = { p, _, _, _ in say(["n": n, "part": p]) }
  let r = PHImageManager.default().requestImage(
    for: a, targetSize: CGSize(width: edge, height: edge), contentMode: .aspectFit, options: o
  ) { image, info in
    if (info?[PHImageResultIsDegradedKey] as? Bool) == true { return }
    work.ended(n)
    if (info?[PHImageCancelledKey] as? Bool) == true { return say(["n": n, "error": "cancelled"]) }
    guard let t = image?.tiffRepresentation, let b = NSBitmapImageRep(data: t),
      let j = b.representation(using: .jpeg, properties: [.compressionFactor: 0.86])
    else {
      let away = (info?[PHImageResultIsInCloudKey] as? Bool) == true
      return say(["n": n, "error": away ? "away" : problem(info?[PHImageErrorKey] as? Error)])
    }
    do {
      try j.write(to: URL(fileURLWithPath: to), options: .atomic)
      say(["n": n, "done": true])
    } catch { say(["n": n, "error": "disk"]) }
  }
  work.began(n) { PHImageManager.default().cancelImageRequest(r) }
}

func original(_ n: Int, _ id: String, _ to: String, _ net: Bool, _ edited: Bool) {
  guard let a = asset(id), let r = resource(a, edited: edited) else { return say(["n": n, "error": "gone"]) }
  let o = PHAssetResourceRequestOptions()
  o.isNetworkAccessAllowed = net
  o.progressHandler = { p in say(["n": n, "part": p]) }
  let url = URL(fileURLWithPath: to)
  guard FileManager.default.createFile(atPath: to, contents: nil), let f = try? FileHandle(forWritingTo: url) else {
    return say(["n": n, "error": "disk"])
  }
  var full = false
  let q = PHAssetResourceManager.default().requestData(for: r, options: o) { d in
    do { try f.write(contentsOf: d) } catch { full = true }
  } completionHandler: { e in
    work.ended(n)
    try? f.close()
    if e == nil && !full { return say(["n": n, "done": true]) }
    try? FileManager.default.removeItem(at: url)
    say(["n": n, "error": full ? "disk" : problem(e)])
  }
  work.began(n) { PHAssetResourceManager.default().cancelDataRequest(q) }
}

// ---------- the PetSits folder, when it is in iCloud Drive ----------
// macOS can take what is in a file off this Mac and leave only its name. Reading it then waits for the
// internet. These look without reading, and ask macOS to fetch what is missing.
let files = DispatchQueue(label: "files", qos: .userInitiated, attributes: .concurrent)

/// True if only the name is here. Before macOS 14 that was a file with a name of its own.
func hollow(_ u: URL) -> Bool {
  var s = stat()
  if lstat(u.path, &s) == 0 { return s.st_flags & UInt32(SF_DATALESS) != 0 }
  return FileManager.default.fileExists(
    atPath: u.deletingLastPathComponent().appendingPathComponent(".\(u.lastPathComponent).icloud").path)
}
func here(_ u: URL) -> Bool {
  if !hollow(u) { return true }
  try? FileManager.default.startDownloadingUbiquitousItem(at: u)
  return false
}
func inCloud(_ root: URL) -> Bool {
  var u = root.resolvingSymlinksInPath()
  while u.path.count > 1 {
    if FileManager.default.isUbiquitousItem(at: u) { return true }
    u.deleteLastPathComponent()
  }
  return false
}
func cloud(_ n: Int, _ root: URL) {
  if !inCloud(root) { return say(["n": n, "done": true, "cloud": false, "waiting": 0]) }
  // On this thread a folder whose list isn't here gives an error at once and doesn't wait.
  let was = getiopolicy_np(IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES, IOPOL_SCOPE_THREAD)
  setiopolicy_np(IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES, IOPOL_SCOPE_THREAD, IOPOL_MATERIALIZE_DATALESS_FILES_OFF)
  defer { setiopolicy_np(IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES, IOPOL_SCOPE_THREAD, was) }
  var waiting = 0
  /// What is in a folder, or nil if its list has to come from iCloud first. Then it is sent for.
  func list(_ u: URL) -> [URL]? {
    if !hollow(u), let some = try? FileManager.default.contentsOfDirectory(at: u, includingPropertiesForKeys: nil) {
      return some
    }
    if !FileManager.default.fileExists(atPath: u.path) && !hollow(u) { return [] }
    waiting += 1
    files.async { _ = try? FileManager.default.contentsOfDirectory(atPath: u.path) }
    return nil
  }
  let timeline = root.appendingPathComponent("Timeline")
  for name in ["timeline.csv", "places.json", "Pets.json", "Light folder.json", "Timeline/timeline.csv"]
  where !here(root.appendingPathComponent(name)) { waiting += 1 }
  for sit in list(timeline) ?? [] where sit.hasDirectoryPath || hollow(sit) {
    guard list(sit) != nil else { continue }
    for name in ["Our story.txt", "Photo details.json", "Photos library.json"]
    where !here(sit.appendingPathComponent(name)) { waiting += 1 }
    for name in ["All images", "Selected images"] { _ = list(sit.appendingPathComponent(name)) }
  }
  say(["n": n, "done": true, "cloud": true, "waiting": waiting])
}

func answer(_ line: String) {
  guard let d = line.data(using: .utf8), let q = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
    let n = q["n"] as? Int, let what = q["do"] as? String
  else { return }
  if what == "cancel" { return work.cancel(q["which"] as? Int ?? -1) }
  // Neither of these has anything to do with Photos.
  let place = URL(fileURLWithPath: q["path"] as? String ?? "/")
  if what == "cloud" { return files.async { cloud(n, place) } }
  if what == "fetched" { return files.async { say(["n": n, "done": true, "here": here(place)]) } }
  let may = PHPhotoLibrary.authorizationStatus(for: .readWrite)
  if what == "may" { return say(["n": n, "done": true, "may": word(may)]) }
  if what == "ask" {
    return PHPhotoLibrary.requestAuthorization(for: .readWrite) { say(["n": n, "done": true, "may": word($0)]) }
  }
  guard may == .authorized || may == .limited else { return say(["n": n, "error": "denied"]) }
  let id = q["id"] as? String ?? "", to = q["to"] as? String ?? "", net = q["net"] as? Bool ?? false
  switch what {
  case "list": slow.async { list(n, q["from"] as? Double ?? 0, q["until"] as? Double ?? 0) }
  case "here": slow.async { here(n, q["cloud"] as? [String] ?? []) }
  case "small": small(n, id, q["edge"] as? Double ?? 560, to, net)
  case "original": original(n, id, to, net, q["edited"] as? Bool ?? true)
  default: say(["n": n, "error": "unknown"])
  }
}

// Says that it runs at all, without going anywhere near Photos.
if CommandLine.arguments.contains("--version") {
  print("1")
  exit(0)
}
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
Thread.detachNewThread {
  while let line = readLine() { DispatchQueue.main.async { answer(line) } }
  exit(0)
}
app.run()

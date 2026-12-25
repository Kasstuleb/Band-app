import CoreMIDI
import Foundation

/// Gives the web app what Safari on iPhone and iPad does not: MIDI keyboards.
/// A small script makes the page see the standard Web MIDI interface; behind
/// it, this class listens to every MIDI source the system has (USB and
/// Bluetooth) and passes each message on.
final class MIDIBridge {
    /// Runs in the page before anything else. The page asks for MIDI in the standard way and gets this.
    static let polyfill = #"""
    (function () {
      if (navigator.requestMIDIAccess || !(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.bandMIDI)) return;
      var native = window.webkit.messageHandlers.bandMIDI;
      var inputs = new Map();
      var access = { inputs: inputs, outputs: new Map(), sysexEnabled: false, onstatechange: null };
      window.__bandMIDI = {
        sources: function (list) {
          var keep = {};
          list.forEach(function (s) {
            keep[s.id] = true;
            if (!inputs.has(s.id)) {
              inputs.set(s.id, {
                id: s.id, name: s.name, manufacturer: '', type: 'input', state: 'connected', connection: 'open', onmidimessage: null,
                open: function () { return Promise.resolve(this); },
                close: function () { return Promise.resolve(this); }
              });
            }
          });
          Array.from(inputs.keys()).forEach(function (id) { if (!keep[id]) inputs.delete(id); });
          if (typeof access.onstatechange === 'function') access.onstatechange({ target: access });
        },
        message: function (id, bytes) {
          var input = inputs.get(id) || inputs.values().next().value;
          if (input && typeof input.onmidimessage === 'function') {
            input.onmidimessage({ data: new Uint8Array(bytes), timeStamp: performance.now(), target: input });
          }
        },
        bluetooth: function () { native.postMessage('bluetooth'); }
      };
      Object.defineProperty(navigator, 'requestMIDIAccess', {
        configurable: true,
        value: function () {
          native.postMessage('start');
          return Promise.resolve(access);
        }
      });
    })();
    """#

    /// Every MIDI source there is now, as [{id, name}].
    var onSources: (([[String: String]]) -> Void)?
    /// One complete MIDI message from the source with this id.
    var onMessage: ((String, [UInt8]) -> Void)?

    private var client = MIDIClientRef()
    private var port = MIDIPortRef()
    private var connected = Set<MIDIEndpointRef>()
    /// The last status byte from each source, for messages that leave it out ("running status").
    private var running: [String: UInt8] = [:]

    /// Start listening, or look again for keyboards. Safe to call many times.
    func start() {
        if client == 0 {
            MIDIClientCreateWithBlock("MUSI" as CFString, &client) { [weak self] _ in
                // something was plugged in or taken out
                DispatchQueue.main.async { self?.connect() }
            }
            MIDIInputPortCreateWithBlock(client, "MUSI in" as CFString, &port) { [weak self] list, refCon in
                let uid = Int32(truncatingIfNeeded: Int(bitPattern: refCon))
                self?.read(list, id: String(uid))
            }
        }
        connect()
    }

    private func connect() {
        var list: [[String: String]] = []
        var present = Set<MIDIEndpointRef>()
        for i in 0..<MIDIGetNumberOfSources() {
            let source = MIDIGetSource(i)
            if source == 0 { continue }
            present.insert(source)
            var uid: Int32 = 0
            MIDIObjectGetIntegerProperty(source, kMIDIPropertyUniqueID, &uid)
            var cf: Unmanaged<CFString>?
            MIDIObjectGetStringProperty(source, kMIDIPropertyDisplayName, &cf)
            let name = cf.map { $0.takeRetainedValue() as String } ?? "MIDI keyboard"
            if !connected.contains(source) {
                // the id rides along with the connection, so each message says which keyboard it is from
                MIDIPortConnectSource(port, source, UnsafeMutableRawPointer(bitPattern: Int(uid)))
            }
            list.append(["id": String(uid), "name": name])
        }
        connected = present
        onSources?(list)
    }

    /// A packet list holds one or more packets, each with one or more messages run together.
    private func read(_ list: UnsafePointer<MIDIPacketList>, id: String) {
        let count = Int(UnsafeRawPointer(list).loadUnaligned(as: UInt32.self))
        let lengthAt = MemoryLayout<MIDIPacket>.offset(of: \MIDIPacket.length) ?? 8
        let dataAt = MemoryLayout<MIDIPacket>.offset(of: \MIDIPacket.data) ?? 10
        let firstAt = MemoryLayout<MIDIPacketList>.offset(of: \MIDIPacketList.packet) ?? 4
        var packet = UnsafeRawPointer(list).advanced(by: firstAt).assumingMemoryBound(to: MIDIPacket.self)
        var all: [UInt8] = []
        for _ in 0..<count {
            let raw = UnsafeRawPointer(packet)
            let length = Int(raw.loadUnaligned(fromByteOffset: lengthAt, as: UInt16.self))
            all.append(contentsOf: UnsafeRawBufferPointer(start: raw.advanced(by: dataAt), count: length))
            packet = UnsafePointer(MIDIPacketNext(packet))
        }
        let messages = split(all, id: id)
        if messages.isEmpty { return }
        DispatchQueue.main.async { [weak self] in
            for message in messages { self?.onMessage?(id, message) }
        }
    }

    /// Cut a run of bytes into whole messages: note on and off, controllers, pitch bend and so on.
    private func split(_ all: [UInt8], id: String) -> [[UInt8]] {
        var out: [[UInt8]] = []
        var status = running[id] ?? 0
        // clock, "still here" and the like are single bytes that may turn up anywhere, even in the middle of
        // another message; they are of no use to the page, so they go first and never cut a message in two
        let bytes = all.filter { $0 < 0xF8 }
        var i = 0
        while i < bytes.count {
            let byte = bytes[i]
            if byte >= 0xF0 {
                // system messages: skip to the next status byte
                status = 0
                i += 1
                while i < bytes.count && bytes[i] < 0x80 { i += 1 }
                continue
            }
            if byte >= 0x80 {
                status = byte
                i += 1
            }
            if status == 0 {
                i += 1
                continue
            }
            let kind = status & 0xF0
            let need = (kind == 0xC0 || kind == 0xD0) ? 1 : 2
            if i + need > bytes.count { break }
            if let cut = bytes[i..<(i + need)].firstIndex(where: { $0 >= 0x80 }) {
                // cut short by a new status byte: drop what there was of this message and go on from
                // that byte (going on from here instead would look at the same bytes for ever)
                i = cut
                continue
            }
            out.append([status] + bytes[i..<(i + need)])
            i += need
        }
        running[id] = status
        return out
    }
}

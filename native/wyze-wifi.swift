import CoreWLAN
import Foundation

struct Request: Decodable {
    let action: String
    let ssid: String?
    let bssid: String?
    let password: String?
}

struct Network: Encodable {
    let ssid: String
    let bssid: String?
}

struct Status: Encodable {
    let interface: String
    let ssid: String?
    let bssid: String?
    let networks: [Network]
}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

do {
    let request = try JSONDecoder().decode(Request.self, from: FileHandle.standardInput.readDataToEndOfFile())
    guard let wifi = CWWiFiClient.shared().interface(), let name = wifi.interfaceName else {
        fail("The Mac has no Wi-Fi interface.")
    }
    var matches: [Network] = []
    switch request.action {
    case "scan":
        matches = try wifi.scanForNetworks(withName: nil).compactMap { network in
            guard let ssid = network.ssid,
                  ssid.lowercased().hasPrefix("wyze_smartplug_ap") else { return nil }
            return Network(ssid: ssid, bssid: network.bssid?.lowercased())
        }
    case "join":
        guard let ssid = request.ssid else { fail("The Wi-Fi network name is missing.") }
        let matches = try wifi.scanForNetworks(withName: ssid).filter { network in
            network.ssid == ssid && (request.bssid == nil || network.bssid?.lowercased() == request.bssid)
        }
        guard let network = matches.max(by: { $0.rssiValue < $1.rssiValue }) else {
            fail("The requested Wi-Fi network is out of range.")
        }
        try wifi.associate(to: network, password: request.password)
    case "status":
        break
    default:
        fail("Unknown Wi-Fi operation.")
    }
    let status = Status(interface: name, ssid: wifi.ssid(), bssid: wifi.bssid()?.lowercased(), networks: matches)
    FileHandle.standardOutput.write(try JSONEncoder().encode(status))
} catch {
    fail("macOS could not finish the Wi-Fi operation. Check Wi-Fi and location access.")
}

import CoreBluetooth
import Foundation

struct Advertisement: Encodable {
    let mac: String
    let mid: String
    let pid: String
}

struct Scan: Encodable {
    let state: String
    let advertisements: [Advertisement]
}

final class Scanner: NSObject, CBCentralManagerDelegate {
    private var manager: CBCentralManager?
    private(set) var state = "unavailable"
    private(set) var advertisements: [String: Advertisement] = [:]

    func scan(seconds: Double) -> Scan {
        guard CBManager.authorization == .allowedAlways else {
            return Scan(state: "permission", advertisements: [])
        }
        manager = CBCentralManager(delegate: self, queue: nil, options: [CBCentralManagerOptionShowPowerAlertKey: false])
        RunLoop.current.run(until: Date().addingTimeInterval(seconds))
        manager?.stopScan()
        return Scan(state: state, advertisements: advertisements.values.sorted { $0.mac < $1.mac })
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if central.state == .poweredOn {
            state = "ready"
            central.scanForPeripherals(withServices: nil)
        } else {
            state = "unavailable"
        }
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
                        advertisementData: [String: Any], rssi RSSI: NSNumber) {
        guard let manufacturer = advertisementData[CBAdvertisementDataManufacturerDataKey] as? Data,
              manufacturer.count >= 12 else { return }
        let bytes = Array(manufacturer)
        guard bytes[0] == 0x70, bytes[1] == 0x08 else { return }
        let mac = bytes[4..<10].map { String(format: "%02x", $0) }.joined()
        advertisements[mac] = Advertisement(mac: mac, mid: String(format: "%02x", bytes[2]), pid: String(format: "%02x", bytes[3]))
    }
}

let seconds = CommandLine.arguments.dropFirst().first.flatMap(Double.init) ?? 5
let result = Scanner().scan(seconds: seconds)
FileHandle.standardOutput.write(try JSONEncoder().encode(result))

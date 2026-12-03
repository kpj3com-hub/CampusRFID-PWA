# Campus RFID PWA

[Open Campus RFID](https://kpj3com-hub.github.io/CampusRFID-PWA/)

Use Campus RFID in Android Chrome, iOS Safari/Home Screen or Windows Edge/Chrome. Open it once over HTTPS with Internet access and allow the service worker to cache its app shell before relying on offline launch. Install the device's private CA from a trusted administrator and grant local-network access if prompted. Connect using the hostname on the device certificate. A QR or profile file from the administrator supplies the hostname and credential, or enter both manually. Treat QR and profile files as confidential. iOS requires system trust for the CA. A verified Operator can choose to remember access in this browser and reconnect automatically. Administrator access is temporary.

## First-time setup

1. Open **First-time setup** from Home or Settings. Scan the administrator-issued QR with the camera, import a PNG/JPG/WebP image or a `.campus-profile` file, or paste the QR image. The image is decoded on this device.
2. The PWA checks HTTPS and the role first. If the check succeeds, continue directly to **Connect**. If HTTPS cannot be confirmed, check the device network and local-network permission, then follow the CA instructions when needed. Confirm the CA with the administrator before installing it. The administrator's HTTPS download link is available under **Advanced and troubleshooting**. Return to the same tab and check HTTPS again.
3. Choose **Connect** after validation. Operators can choose to remember access on this device. Disconnect pauses automatic reconnect. Open Settings to reconnect or forget it. If a previous version saved an encrypted profile, use the existing QR to sign in again. The old profile can be removed in Advanced settings.

**HTTP 431** means the device rejected the request headers. Ask the administrator to confirm the device firmware. Browsers sometimes hide preflight or TLS failures from the PWA. If HTTPS responds without credentials but the authenticated request fails, check browser permissions and firmware compatibility.

## Set up Wi-Fi without Internet

1. Trust the device CA before switching networks. Join the device's `campus-<id>-setup` Wi-Fi using the assigned WPA2 passphrase. Stay on that network if the system reports no Internet. If the OS opens a network sign-in window, dismiss it and use the full browser.
2. Open [the setup portal](https://192.168.4.1/setup) directly, or use **Device Wi-Fi setup** from the PWA connection screen. The certificate must include `192.168.4.1` as an IP SAN. The ESP32 serves the page locally even when the PWA cache is empty. Keep certificate verification enabled.
3. On Order 007 firmware, choose the destination Wi-Fi from the list, enter its password and select **Connect**. For a hidden network, enter the SSID manually. If the device cannot join, stay on its setup network and try again. After the setup AP closes, join the LAN and connect to the reader from Campus RFID.

The app shell can launch offline after caching. Live registry records and workflows still require a trusted HTTPS connection to the device. The device queues locally confirmed transactions when Google backup is unreachable.

Registry admins can download workbook headers, import up to 100 consecutive rows, preview validation and confirm an atomic create-only import. In Excel, format identifiers and UIDs as Text before entering values. Reports export as XLSX and printable PDF. The PDF preserves the rendered Thai page.

Selected interface icons were supplied for Campus RFID and published with the owner’s permission.

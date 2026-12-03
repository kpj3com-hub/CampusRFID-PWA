# Campus RFID PWA

[Open Campus RFID](https://kpj3com-hub.github.io/CampusRFID-PWA/)

Use Campus RFID in Android Chrome, iOS Safari/Home Screen or Windows Edge/Chrome. Open it once over HTTPS with Internet access and allow the service worker to cache its app shell before relying on offline launch. Install the device's private CA from a trusted administrator and grant local-network access if prompted. Connect using the hostname on the device certificate. A QR or profile file from the administrator supplies the hostname and credential, or enter both manually. Treat QR and profile files as confidential. iOS requires system trust for the CA. A saved PWA profile is opt-in and encrypted with a passphrase.

## First-time setup

Open **First-time setup** on Home or in Settings. Choose the operating system if automatic selection differs. Use the CA link supplied by your administrator, or scan or import the approved connection profile and download its embedded CA certificate. Confirm the CA with your administrator before installing it. Follow the pictured instructions, return to the same browser tab and select **Connect**. The browser validates HTTPS using system trust, and the app checks that the authenticated device and role match the profile before opening Home. Leave the passphrase blank for a temporary session, or enter a long passphrase to save an encrypted profile on that browser.

## Set up Wi-Fi without Internet

1. Trust the device CA before switching networks. Join the device's `campus-<id>-setup` Wi-Fi using the assigned WPA2 passphrase. Stay on that network if the system reports no Internet. If the OS opens a network sign-in window, dismiss it and use the full browser.
2. Open [the setup portal](https://192.168.4.1/setup) directly, or use **Device Wi-Fi setup** from the PWA connection screen. The certificate must include `192.168.4.1` as an IP SAN. The ESP32 serves the page locally even when the PWA cache is empty. Keep certificate verification enabled.
3. Enter the destination SSID, Wi-Fi password and the device pairing code. If the device cannot join, remain on the setup network and retry. After the setup AP closes, join the same LAN as the ESP32 and connect to the reader from Campus RFID.

The app shell can launch offline after caching. Live registry records and workflows still require a trusted HTTPS connection to the device. The device queues locally confirmed transactions when Google backup is unreachable.

Registry admins can download workbook headers, import up to 100 consecutive rows, preview validation and confirm an atomic create-only import. In Excel, format identifiers and UIDs as Text before entering values. Reports export as XLSX and printable PDF. The PDF preserves the rendered Thai page.

Selected interface icons were supplied for Campus RFID and published with the owner’s permission.

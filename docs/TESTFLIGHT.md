# Recapturing the TestFlight session

TestFlight builds are read from the private API the TestFlight iPhone app uses
(`GET https://testflight.apple.com/v3/accounts/<account id>/apps`), authenticated with session
headers copied from that app. Apple eventually invalidates the session. When that happens the tracker
logs:

```text
failed to check TestFlight: TestFlight API responded 401 Unauthorized (session expired or invalid: recapture the TF_* headers)
```

`/ios/index` keeps serving the last known build, and the App Store version and the join-link status
keep updating because they don't use the session. Only new TestFlight builds are missed until you
recapture.

## What you need

- An iPhone signed in to the TestFlight app with the Apple ID that has the Discord beta installed.
- A PC on the same Wi-Fi with [mitmproxy](https://mitmproxy.org) (`pip install mitmproxy`).

## Steps

1. **Start the proxy** on the PC:

   ```sh
   mitmweb --listen-port 8888
   ```

   Port 8080 is avoided because `pnpm dev` uses it. The web UI opens at <http://127.0.0.1:8081>.

2. **Point the iPhone at it**: Settings → Wi-Fi → (i) next to the network → Configure Proxy →
   Manual. Server is the PC's LAN IP (`ipconfig`, e.g. `192.168.1.20`), port `8888`.
   If no traffic shows up in mitmweb, allow Python through the Windows firewall.

3. **Trust the mitmproxy certificate**:
   - In Safari on the iPhone open <http://mitm.it> and download the iOS profile.
   - Settings → General → VPN & Device Management → install the profile.
   - Settings → General → About → Certificate Trust Settings → enable full trust for mitmproxy.

4. **Trigger the request**: open TestFlight and pull to refresh the app list.

5. **Find it in mitmweb**: filter with `~u testflight.apple.com/v3/accounts` and select
   `GET …/v3/accounts/<id>/apps`.

6. **Copy the values** from that request:

   | From the request | Variable |
   | --- | --- |
   | `<id>` in the URL path | `TF_ACCOUNT_ID` |
   | `X-Session-Id` header | `TF_SESSION_ID` |
   | `X-Session-Digest` header | `TF_SESSION_DIGEST` |
   | `User-Agent` header | `TF_USER_AGENT` |
   | `X-Apple-Store-Front` header | `TF_APPLE_STORE_FRONT` |
   | `X-Apple-Device-Model` header | `TF_APPLE_DEVICE_MODEL` |
   | `X-Request-Id` header | `TF_REQUEST_ID` |
   | `X-Apple-AMD-M` header | `TF_AMD_M` |

7. **Clean up the phone**: turn the Wi-Fi proxy off, then delete the mitmproxy profile (or at
   least turn its full trust off). While trusted, it can read all of the phone's HTTPS traffic.

If TestFlight shows a connection error while proxied, it's rejecting the certificate. Re-check the
full-trust switch in step 3.

## Put the new values in place

Set the `TF_*` variables in `.env` or wherever your deployment keeps its environment, then restart
the tracker.

Use one session in one place. Running the same session from two machines at the same time may be
what gets it invalidated.

## Check that it works

- The tracker logs `testflight: … -> <version> (<build>)` on the next poll, or shows no TestFlight
  error if the build hasn't changed.
- `GET /ios/index` shows `latest.testflight` with a current `build`.
- `GET /ios/testflight/apps` returns 200 instead of 503
  (`testflight data not ready` means no poll has succeeded since the last restart).

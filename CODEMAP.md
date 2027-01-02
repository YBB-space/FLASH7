# FLASH7 code map

Search the exact element ID or function with `rg` before reading a large file.

| Area | Source file |
| --- | --- |
| Shared markup, DAQ panels, boot loading | `ui/shared/document.html` |
| PC navigation and extracted dashboard styles | `ui/desktop/navigation.html`, `ui/desktop/dashboard.css` |
| Mobile navigation and board header | `ui/mobile/navigation.html`, `ui/mobile/board-header.html` |
| Mobile extracted dashboard styles | `ui/mobile/dashboard.css` |
| PC drawers and presentation controls | `scripts/ui/desktop/layout.js` |
| PC large map placement | `ui/desktop/flight-data.css`, `scripts/ui/desktop/layout.js` |
| Desktop split entry, waiting screen and companion display | `ui/desktop/split-entry.html`, `ui/desktop/split-display.html`, `ui/desktop/split-display.css`, `scripts/ui/desktop/split-entry.js`, `scripts/ui/desktop/split-display.js` |
| Display-session handshake, isolation and cleanup | `scripts/ui/shared/split-link.js` |
| Companion plots, muted palette and shared gyro scale | `scripts/ui/shared/flight-charts.js` |
| Shared link-quality scales and 30-second charts | `scripts/ui/shared/link-quality.js` |
| 3D attitude picture of the telemetry screen and the online viewer | `scripts/ui/shared/attitude-view.js`; its angles in `scripts/ui/desktop/split-entry.js` |
| ARM and pyro output texts of every screen | `readArmDisplay`, `readPyroDisplay` in `scripts/flash7-shell.js` |
| Radio link test of ARAEA-I: run counters, limits and report rows | `scripts/ui/shared/link-test.js`; dialog and workbook in `scripts/flash7-views.js` |
| Touch panels, tablet controls, fullscreen | `scripts/ui/mobile/layout.js` |
| Moving panels and back, chosen tabs, toggle cards, closing on an outside click, safe HTML text | `scripts/ui/shared/dom-helpers.js` |
| Serial command and reply waiting | `requestSerialReply()` in `scripts/flash7-transport.js` |
| Board HTTP requests and time limits | `withRequestTimeout()` in `scripts/flash7-core.js`; `requestBoardCommandHttp()`, `sendBoardActionHttp()` in `scripts/flash7-transport.js`; `requestStorageHttp()` in `scripts/flash7-storage.js` |
| Stored flight record versions | `decodeReplaySamplePayload()` in `scripts/flash7-charts-replay.js`; each version extends the previous one |
| Platform detection and event coordination | `scripts/ui/shared/layout.js`, `scripts/ui/shared/layout-events.js` |
| 3D framing, view controls and render budget | `scripts/ui/shared/scene3d.js`, `ui/shared/scene3d-controls.html` |
| 3D sky, ground and adaptive grid | `scripts/ui/shared/scene3d-environment.js` |
| 3D shared and platform styles | `ui/shared/scene3d.css`, `ui/desktop/scene3d.css`, `ui/mobile/scene3d.css` |
| Ordered runtime manifest and lifecycle/store | `flash7-loader.js` |
| DAQ mock state, sequence, event log | `scripts/flash7-shell.js` |
| DOM bindings and button events | `scripts/flash7-bootstrap.js` |
| Startup order | `bootAfterDomReady()` in `scripts/flash7-bootstrap.js` calls the `cache…Elements()` and `bind…()` sections |
| Command text to serial line, critical commands | `SERIAL_COMMAND_PATHS`, `CRITICAL_COMMAND_PATHS`, `sendCommand()` in `scripts/flash7-command.js` |
| Mission block row: build, show, read | `missionBlockRowHtml()`, `updateMissionBlockRowUi()`, `readMissionBlockFromRow()` in `scripts/flash7-mission.js` |
| Simulated flight | `buildSimSample()`, `runSimFlight()`, `stepSimFlight()` in `scripts/flash7-shell.js` |
| Recovery limits of ARAEA-I: warnings in flight, table in the report | `FLIGHT_RECORD`, `checkFlightDescent()` in `scripts/ui/shared/flight-record.js`; `buildRecoveryCriteria()` in `scripts/flash7-report.js` |
| Runtime alarms (link, packet rate, GPS, barometer, recording) | `ALARM_DEFS`, `evaluateRuntimeAlarms()` in `scripts/flash7-views.js`; expected packet rates `STREAM_RATES` in `scripts/flash7-core.js` |
| Report rows and charts | `buildAvionicsRawRow()`, `buildAvionicsReportCharts()` in `scripts/flash7-report.js` |
| Shared rendering and shared UI | `scripts/flash7-views.js` |
| Telemetry processing | `scripts/flash7-telemetry.js` |
| Board connection state (`connOk`, `wsConnected`, retry timer) | changed only in `scripts/flash7-transport.js`: `markBoardLinkUp()`, `setBoardLinkDown()`, `closeWsLink()`, `reconnectWsNow()` |
| Clearing received data and sequence state | `resetReceivedSamples()`, `clearBoardReadings()`, `resetSequenceState()` in `scripts/flash7-telemetry.js`; `showSequenceIdle()` in `scripts/flash7-charts-replay.js` |
| Launcher auto raise and its stop angle | `updateLauncherAutoTilt()` in `scripts/flash7-hardware.js`, called for every received sample |
| Where a shared variable is declared | in the file that uses it; `scripts/flash7-core.js` keeps only what several files share |
| Steps for one received sample | `onIncomingSample()` in `scripts/flash7-telemetry.js`; reading in `readSensorFields()`, `readBoardSwitches()`, `readSequenceFields()`; showing in `renderTelemetryMetrics()`, `renderTelemetrySequenceAndCharts()` |
| Limits and defaults of settings sent to the board | `MISSION_BOARD_SETTINGS`, `IGNITION_MS_RANGE`, `COUNTDOWN_SEC_RANGE`, `PYRO_TEST_MS_RANGE` in `scripts/flash7-shell.js`; keep the input boxes in `ui/shared/document.html` equal |
| USB connection steps | `serialConnect()` with `chooseSerialPort()`, `openSerialPort()`, `verifySerialBoard()` in `scripts/flash7-transport.js` |
| Opening replay files | `loadReplayFiles()` in `scripts/flash7-bootstrap.js` |
| Storage and replay | `scripts/flash7-storage.js`, `scripts/flash7-charts-replay.js` |
| Shared colour names (`--color-*`) | `styles/src/00-palette.css` |
| Shared DAQ component styles | `styles/src/03-components.css` |
| Shared consistency styles | `styles/src/04-consistency.css` |

Generated outputs: `flash7.html`, `split-display.html`, `flash7.runtime.js`, `styles/flash7-app.css`, `mobile_app_native/www/`. Edit sources, then `npm run build` and `npm run check`.

`FLASH7_PROGRAM_DIAGRAM.md` describes the protocol/runtime architecture; use this map for current presentation source paths.

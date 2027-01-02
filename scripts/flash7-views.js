    const ALERT_LEVEL = Object.freeze({
      INFO: "info",
      NOTICE: "notice",
      WARNING: "warning",
      CRITICAL: "critical"
    });
    const STATUS_MAP_KR_BOUNDS = Object.freeze({south:33.0, west:124.5, north:38.9, east:131.9});
    const FLASH_LINK_CHART_WINDOW_MS = 30000;
    const FLASH_LINK_CHART_SAMPLE_MS = 200;

    const ALARM_HISTORY_MAX = 100;
    const EVENT_LOG_MAX = 5000;
    const LOG_TRIM_CHUNK = 128;
    const GYRO_TERRAIN_DEFAULT_CAMERA_DISTANCE = 2.4;
    let lastMobilePreviewOnline = null;
    let statusMapViewportBindingsReady = false;
    let statusMapResizeObserver = null;
    let statusMapRefreshRaf = null;
    let statusMapRefreshTimers = [];
    const cameraGyroPreviewPortalState = {
      homeParent: null,
      homeNextSibling: null,
      mounted: false
    };
    const statusMapViewportPortalState = {
      homeParent: null,
      homeNextSibling: null,
      mounted: false
    };
    const mobileMapPreviewPortalState = {
      homeParent: null,
      homeNextSibling: null,
      mounted: false
    };
    const cameraMapPreviewPortalState = {
      homeParent: null,
      homeNextSibling: null,
      mounted: false
    };
    const ALARM_DEFS = Object.freeze({
      WS_DISCONNECTED: {
        level: ALERT_LEVEL.WARNING,
        textKey: "alarmWsDisconnected",
        clearKey: "alarmWsRecovered",
        sticky: true,
        rateLimitMs: 8000
      },
      DATA_TIMEOUT: {
        level: ALERT_LEVEL.CRITICAL,
        textKey: "alarmDataTimeout",
        clearKey: "alarmDataTimeoutClear",
        sticky: true,
        rateLimitMs: 12000
      },
      RX_HZ_DROP: {
        level: ALERT_LEVEL.WARNING,
        textKey: "alarmRxHzDrop",
        clearKey: "alarmRxHzRecovered",
        sticky: true,
        rateLimitMs: 10000
      },
      GPS_FIX_LOST: {
        level: ALERT_LEVEL.WARNING,
        textKey: "alarmGpsFixLost",
        clearKey: "alarmGpsFixRecovered",
        sticky: true,
        rateLimitMs: 8000
      },
      GPS_FIX_RECOVERED: {
        level: ALERT_LEVEL.INFO,
        textKey: "alarmGpsFixRecovered",
        rateLimitMs: 4000
      },
      BARO_FAILED: {
        level: ALERT_LEVEL.WARNING,
        textKey: "alarmBaroFailed",
        clearKey: "alarmBaroRecovered",
        sticky: true,
        rateLimitMs: 8000
      },
      BOARD_RECORD_STOPPED: {
        level: ALERT_LEVEL.WARNING,
        textKey: "alarmBoardRecordStopped",
        clearKey: "alarmBoardRecordRecovered",
        sticky: true,
        rateLimitMs: 8000
      },
      RELAY_LOCKOUT: {
        level: ALERT_LEVEL.CRITICAL,
        textKey: "alarmRelayLockout",
        sticky: true,
        rateLimitMs: 15000
      },
      REPLAY_FORMAT: {
        level: ALERT_LEVEL.WARNING,
        textKey: "alarmReplayFormat",
        rateLimitMs: 3000
      },
      REPLAY_AUTOSTOP: {
        level: ALERT_LEVEL.NOTICE,
        textKey: "alarmReplayAutoStop",
        rateLimitMs: 1500
      },
      WS_BACKPRESSURE: {
        level: ALERT_LEVEL.WARNING,
        textKey: "alarmWsBackpressure",
        rateLimitMs: 15000
      },
      COMMAND_UNDELIVERED: {
        level: ALERT_LEVEL.WARNING,
        textKey: "alarmCommandUndelivered",
        rateLimitMs: 10000
      },
      INTERNAL_EXCEPTION: {
        level: ALERT_LEVEL.WARNING,
        textKey: "alarmInternalException",
        rateLimitMs: 10000
      }
    });
    const silentExceptionState = {};
    const VIRTUAL_MISSION_END_MS = 1500; // after the second output
    let virtualMissionTimes = {ch1Ms:0, ch2Ms:0};
    let virtualMissionStartMs = 0;
    let virtualMissionTimer = null;
    let virtualMissionCh1Logged = false;
    let virtualMissionCh2Logged = false;
    let inspectionSyncPendingValue = null;
    let inspectionSyncPendingUntilMs = 0;
    let lastMissionStandbyAckKey = "";
    let gpsFixAlarmState = null;
    // A board that has just started needs a moment for its first measurement (assumption).
    const BARO_ALARM_HOLD_MS = 1000;
    let baroFailedSinceMs = 0;
    // Places the map may show: Korea, and west Texas with southern New Mexico for IREC.
    const STATUS_MAP_REGIONS = Object.freeze([
      STATUS_MAP_KR_BOUNDS,
      Object.freeze({south:29.0, west:-108.0, north:34.0, east:-100.5})
    ]);
    const FLIGHT_PHASE_GRAVITY_MPS2 = 9.80665;
    const FLIGHT_PHASE_STABLE_SAMPLES = 3;
    const FLIGHT_PHASE_LABELS = Object.freeze({
      PRE_FLIGHT: "PRE_FLIGHT",
      POWERED_FLIGHT: "POWERED_FLIGHT",
      COASTING: "COASTING",
      DESCENT: "DESCENT",
      LANDED: "LANDED"
    });
    const FLIGHT_PHASE_STATUS = Object.freeze({
      PRE_FLIGHT: "warn",
      POWERED_FLIGHT: "bad",
      COASTING: "ok",
      DESCENT: "warn",
      LANDED: "ok"
    });
    const SERVO_MIN_DEG = 0;
    const SERVO_SERIAL_REPLY_TIMEOUT_MS = 1200;
    let servoInfo = null;
    let servoInfoLastMs = 0;
    let servoInfoWarned = false;
    const INSPECTION_STEPS = [
      {key:"link",    check:()=>simEnabled || connOk},
      {key:"serial",  check:()=>simEnabled || (!serialEnabled) || serialConnected},
      {key:"relay",   check:()=>!lockoutLatched},
    ];
    const INSPECTION_STEP_INFO = {
      link:{labelKey:"inspectionLabelLink", descKey:"inspectionDescLink"},
      serial:{label:"WebSerial", descKey:"inspectionDescSerial"},
      switch:{labelKey:"inspectionLabelSwitch", descKey:"inspectionDescSwitch"},
      relay:{label:"RelaySafe/LOCKOUT", descKey:"inspectionDescRelay"}
    };
    const MAX_VISIBLE_LOG = 500;
    let flashLinkUiRxHz = 0;
    let flashLinkUiLossPermille = 0;
    let flashLinkUiRssiDbm = NaN;
    let flashLinkUiRssiValid = false;
    let flashLinkUiPeer = "--";
    let flashLinkUiHasStatus = false;
    let flashLinkUiTargetNodeId = 1;
    let flashLinkStage1Connected = false;
    let flashLinkStage2Connected = false;
    let flashLinkStage1Route = "direct";
    let flashLinkStage1DirectConnected = false;
    let flashLinkStage1RelayConnected = false;
    let flashLinkStage2Route = "relay";
    let flashLinkStage2DirectConnected = false;
    let flashLinkStage2RelayConnected = false;
    let flashLinkDisplayDataMode = null;
    let flashLinkGroundBlanked = false;
    const FLASH_LINK_CHART_MAX_POINTS = Math.ceil(FLASH_LINK_CHART_WINDOW_MS / FLASH_LINK_CHART_SAMPLE_MS) + 12;
    const FLASH_LINK_CHART_STORAGE_KEY = "flash7_flash_link_chart_metric";
    let flashLinkChartSamples = [];
    let flashLinkChartMetric = "rssi";
    const dashboardStageLinkChartMetrics = {1:"rssi", 2:"rssi"};
    const dashboardStageLinkChartLastSampleMs = {1:0, 2:0};
    let dashboardSectionView = "telemetry";
    let flashLinkChartLastSampleMs = 0;
    let flashLinkChartRaf = 0;
    let flashLinkChartResizeObserver = null;
    let pendingOperationModeConfirm = null;
    let lastConfirmedOperationMode = null;
    let flashLinkRoleUnlockLastSeq = 0;
    let flashLinkRoleUnlockLatched = false;
    let flashLinkRoleConfigLastConfirmedKey = "";
    let flashLinkStage2MismatchDetected = false;
    // One-minute check of the two-stage missions; ARAEA-I runs LINK_TEST.
    const FLASH_LINK_CHECK = Object.freeze({runs:1, runMs:60000, sampleMs:200});
    const FLASH_LINK_REPORT_COUNTDOWN_SEC = 3;
    const DATA_TIMEOUT_ALARM_MS = 4500;
    let lastWsQueueDropCount = 0;



    function formatStatusMapCoord(v){
      return Number(v).toFixed(5);
    }
    function isStatusMapInKorea(lat, lon){
      return lat >= STATUS_MAP_KR_BOUNDS.south &&
             lat <= STATUS_MAP_KR_BOUNDS.north &&
             lon >= STATUS_MAP_KR_BOUNDS.west &&
             lon <= STATUS_MAP_KR_BOUNDS.east;
    }
    function getStatusMapRegion(lat, lon){
      return STATUS_MAP_REGIONS.find(area=>lat >= area.south && lat <= area.north && lon >= area.west && lon <= area.east) || STATUS_MAP_KR_BOUNDS;
    }
    function getStatusMapRegionBounds(){
      const area = getStatusMapRegion(statusMapState.lat, statusMapState.lon);
      return [[area.south, area.west], [area.north, area.east]];
    }
    // Where the map rests without a live fix: the simulated launch site, or home.
    function getStatusMapHome(){
      return isSimulatedLaunchSite() ? SIM_LAUNCH_SITE : STATUS_MAP_DEFAULT;
    }
    function resetStatusMapToHome(){
      const home = getStatusMapHome();
      statusMapState.hasLiveFix = false;
      statusMapSetMarker(home.lat, home.lon, {recenter:true, zoom:home.zoom});
    }
    function clampStatusMapPosition(lat, lon){
      if(getStatusMapRegion(lat, lon) !== STATUS_MAP_KR_BOUNDS) return {lat, lon};
      return {
        lat: Math.max(STATUS_MAP_KR_BOUNDS.south, Math.min(STATUS_MAP_KR_BOUNDS.north, lat)),
        lon: Math.max(STATUS_MAP_KR_BOUNDS.west, Math.min(STATUS_MAP_KR_BOUNDS.east, lon))
      };
    }
    function clearStatusMapTileProbeTimer(){
      if(statusMapState.tileProbeTimer){
        clearTimeout(statusMapState.tileProbeTimer);
        statusMapState.tileProbeTimer = null;
      }
    }
    function getStatusMapOfflineMarkerPosition(){
      const area = getStatusMapRegion(statusMapState.lat, statusMapState.lon);
      const lonRange = area.east - area.west;
      const latRange = area.north - area.south;
      if(!(lonRange > 0) || !(latRange > 0)){
        return {left: 50, top: 50};
      }
      const lonNorm = (statusMapState.lon - area.west) / lonRange;
      const latNorm = (area.north - statusMapState.lat) / latRange;
      return {
        left: Math.max(8, Math.min(92, lonNorm * 100)),
        top: Math.max(8, Math.min(92, latNorm * 100))
      };
    }
    function ensureStatusMapOfflineLayer(){
      if(!el.statusMap) return null;
      let layer = el.statusMap.querySelector(".status-map-offline");
      if(layer) return layer;
      layer = document.createElement("div");
      layer.className = "status-map-offline";
      layer.innerHTML =
        "<div class=\"status-map-offline-kr\" aria-hidden=\"true\"></div>" +
        "<div class=\"status-map-offline-jeju\" aria-hidden=\"true\"></div>" +
        "<div class=\"status-map-offline-marker\" aria-hidden=\"true\">🚀</div>" +
        "<div class=\"status-map-offline-badge\" aria-hidden=\"true\">OFFLINE</div>" +
        "<div class=\"status-map-offline-label\" aria-hidden=\"true\">Offline map</div>" +
        "<button class=\"status-map-troubleshoot-btn\" id=\"statusMapTroubleshootBtn\" type=\"button\">문제 해결하기</button>";
      el.statusMap.appendChild(layer);
      const troubleshootBtn = layer.querySelector(".status-map-troubleshoot-btn");
      if(troubleshootBtn){
        troubleshootBtn.addEventListener("click", (ev)=>{
          ev.preventDefault();
          ev.stopPropagation();
          showGpsHelpModal();
        });
      }
      return layer;
    }
    function updateStatusMapOfflineMarker(){
      if(!el.statusMap) return;
      const layer = el.statusMap.querySelector(".status-map-offline");
      if(!layer) return;
      const marker = layer.querySelector(".status-map-offline-marker");
      if(!marker) return;
      const inKorea = getStatusMapRegion(statusMapState.lat, statusMapState.lon) === STATUS_MAP_KR_BOUNDS;
      layer.querySelectorAll(".status-map-offline-kr,.status-map-offline-jeju").forEach(shape=>{ shape.hidden = !inKorea; });
      const pos = getStatusMapOfflineMarkerPosition();
      marker.style.left = pos.left.toFixed(2) + "%";
      marker.style.top = pos.top.toFixed(2) + "%";
    }
    // Drops only our own handlers. A plain off() also drops the one Leaflet uses to detach a removed layer
    // from the map, and the map then fails on its next long move.
    function silenceMapTileLayer(layer){
      layer.off("loading tileload tileerror load");
    }
    // A map problem must never keep a received sample from being recorded.
    function drawMapSafely(draw){
      try{ draw(); }catch(e){ reportSilentException("map", e); }
    }
    function setStatusMapTileOffline(offline){
      const next = !!offline;
      statusMapState.tileOffline = next;
      if(!el.statusMap) return;
      el.statusMap.classList.toggle("status-map-canvas--offline", next);
      if(next){
        // Stop repeated local tile retries when no tile ever loaded.
        if(!isStatusMapViewportExpanded() && statusMapState.tileLoadCount === 0 && statusMapState.tileLayer){
          try{
            silenceMapTileLayer(statusMapState.tileLayer);
            statusMapState.tileLayer.remove();
          }catch(e){}
          statusMapState.tileLayer = null;
        }
        ensureStatusMapOfflineLayer();
        updateStatusMapOfflineMarker();
      }else{
        const layer = el.statusMap.querySelector(".status-map-offline");
        if(layer) layer.remove();
      }
      updateStatusMapHud();
    }
    function scheduleStatusMapTileProbe(onUnavailable){
      clearStatusMapTileProbeTimer();
      statusMapState.tileProbeTimer = setTimeout(()=>{
        statusMapState.tileProbeTimer = null;
        if(statusMapState.tileCycleLoadCount > 0){
          setStatusMapTileOffline(false);
          return;
        }
        if(!onUnavailable || !onUnavailable()) setStatusMapTileOffline(true);
      // A fullscreen resize or wheel-zoom can legitimately leave the current
      // tile cycle empty for a few seconds on a slow link. Do not replace the
      // map with the offline canvas while that normal cycle is still settling.
      }, 4200);
    }
    function getStatusMapTileSource(index){
      const idx = Number(index);
      if(!Number.isInteger(idx)) return null;
      if(idx < 0 || idx >= STATUS_MAP_TILE_SOURCES.length) return null;
      return STATUS_MAP_TILE_SOURCES[idx];
    }
    function attachStatusMapTileLayer(map, sourceIndex){
      if(!map || typeof window.L === "undefined") return false;
      const source = getStatusMapTileSource(sourceIndex);
      if(!source) return false;
      clearStatusMapTileProbeTimer();
      if(statusMapState.tileLayer){
        try{
          const oldLayer = statusMapState.tileLayer;
          statusMapState.tileLayer = null;
          silenceMapTileLayer(oldLayer);
          requestAnimationFrame(()=>{
            try{
              if(oldLayer && oldLayer._map) oldLayer.remove();
            }catch(_e){}
          });
        }catch(e){}
      }
      statusMapState.tileLoadCount = 0;
      statusMapState.tileErrorCount = 0;
      statusMapState.tileCycleLoadCount = 0;
      statusMapState.tileCycleErrorCount = 0;
      statusMapState.tileSourceIndex = sourceIndex;
      const layerOptions = {
        bounds: window.L.latLngBounds(getStatusMapRegionBounds()),
        noWrap: true,
        minZoom: 6,
        maxZoom: 19,
        keepBuffer: 3,
        updateWhenIdle: true,
        updateWhenZooming: false,
        updateInterval: 160,
        attribution: source.attribution
      };
      if(source.subdomains) layerOptions.subdomains = source.subdomains;
      const tileLayer = window.L.tileLayer(source.url, layerOptions);
      const tryFallback = ()=>{
        if(statusMapState.tileLayer !== tileLayer || statusMapState.tileCycleLoadCount > 0) return false;
        const nextIndex = sourceIndex + 1;
        const nextSource = getStatusMapTileSource(nextIndex);
        if(!nextSource) return false;
        console.warn("[MAP] tile source fallback -> " + nextSource.id);
        return attachStatusMapTileLayer(map, nextIndex);
      };
      tileLayer.on("loading", ()=>{
        statusMapState.tileCycleLoadCount = 0;
        statusMapState.tileCycleErrorCount = 0;
        scheduleStatusMapTileProbe(tryFallback);
      });
      tileLayer.on("tileload", ()=>{
        statusMapState.tileLoadCount += 1;
        statusMapState.tileCycleLoadCount += 1;
        if(statusMapState.tileOffline){
          setStatusMapTileOffline(false);
        }
      });
      tileLayer.on("tileerror", ()=>{
        statusMapState.tileErrorCount += 1;
        statusMapState.tileCycleErrorCount += 1;
        // A few tiles can fail while the rest of the zoom level is still
        // loading. Defer fallback until Leaflet completes the whole cycle.
      });
      tileLayer.on("load", ()=>{
        if(statusMapState.tileCycleLoadCount > 0){
          setStatusMapTileOffline(false);
          return;
        }
        if(statusMapState.tileCycleErrorCount > 0){
          if(!tryFallback()){
            setStatusMapTileOffline(true);
          }
        }
      });
      statusMapState.tileLayer = tileLayer;
      tileLayer.addTo(map);
      scheduleStatusMapTileProbe(tryFallback);
      return true;
    }
    function patchStatusMapLeafletSafety(){
      const L = window.L;
      if(!L || !L.GridLayer || !L.GridLayer.prototype || L.GridLayer.prototype._flash7SafePatched) return;
      const proto = L.GridLayer.prototype;
      const originalUpdate = proto._update;
      if(typeof originalUpdate === "function"){
        proto._update = function(center){
          if(!this || !this._map || typeof this._map.getCenter !== "function") return;
          return originalUpdate.call(this, center);
        };
      }
      proto._flash7SafePatched = true;
    }
    function syncStatusMapInteractionMode(){
      if(!statusMapState.map) return;
      const expanded = isStatusMapViewportExpanded();
      const lockCollapsed = isPhoneLandscapeLayout() && !expanded;
      const allow = !lockCollapsed;
      const map = statusMapState.map;
      const setLeafletHandler = (handler, on)=>{
        if(!handler || typeof handler.enable !== "function" || typeof handler.disable !== "function") return;
        if(on) handler.enable();
        else handler.disable();
      };
      setLeafletHandler(map.dragging, allow);
      setLeafletHandler(map.touchZoom, allow);
      setLeafletHandler(map.doubleClickZoom, allow);
      setLeafletHandler(map.scrollWheelZoom, expanded);
      setLeafletHandler(map.boxZoom, allow);
      setLeafletHandler(map.keyboard, allow);
      if(map.tap) setLeafletHandler(map.tap, allow);
      if(lockCollapsed && statusMapState.hasLiveFix){
        const zoomVal = isFinite(map.getZoom()) ? map.getZoom() : statusMapState.zoom;
        map.setView([statusMapState.lat, statusMapState.lon], zoomVal, {animate:false});
      }
    }
    function updateStatusMapUserLocationMarker(lat, lon, accuracyM){
      if(!statusMapState.map || typeof window.L === "undefined") return;
      const latNum = Number(lat);
      const lonNum = Number(lon);
      if(!isFinite(latNum) || !isFinite(lonNum)) return;
      const ll = [latNum, lonNum];
      const acc = Math.max(6, Math.min(4000, Number(accuracyM) || 16));
      if(!statusMapState.userAccuracyCircle){
        statusMapState.userAccuracyCircle = window.L.circle(ll, {
          radius: acc,
          color: "rgba(56,189,248,0.75)",
          weight: 1,
          fillColor: "rgba(56,189,248,0.26)",
          fillOpacity: 0.26,
          interactive: false
        }).addTo(statusMapState.map);
      }else{
        statusMapState.userAccuracyCircle.setLatLng(ll);
        statusMapState.userAccuracyCircle.setRadius(acc);
      }
      if(!statusMapState.userMarker){
        statusMapState.userMarker = window.L.circleMarker(ll, {
          radius: 5,
          color: "rgba(191,219,254,0.96)",
          weight: 2,
          fillColor: "#2563eb",
          fillOpacity: 0.95,
          interactive: false
        }).addTo(statusMapState.map);
      }else{
        statusMapState.userMarker.setLatLng(ll);
      }
      if(statusMapState.marker && statusMapState.marker.getElement){
        const markerEl = statusMapState.marker.getElement();
        if(markerEl && markerEl.parentNode && markerEl.parentNode.appendChild){
          markerEl.parentNode.appendChild(markerEl);
        }
      }
    }
    function startStatusMapUserLocationWatch(){
      if(!statusMapState.map) return;
      if(statusMapState.userWatchId != null) return;
      if(!navigator.geolocation || !window.isSecureContext) return;
      try{
        statusMapState.userWatchId = navigator.geolocation.watchPosition((pos)=>{
          if(!pos || !pos.coords) return;
          updateStatusMapUserLocationMarker(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
        }, ()=>{
          statusMapState.userWatchId = null;
        }, {
          enableHighAccuracy: true,
          maximumAge: 12000,
          timeout: 14000
        });
      }catch(e){
        statusMapState.userWatchId = null;
      }
    }
    function isStatusMapViewportExpanded(){
      return !!(el.statusMapViewport && el.statusMapViewport.classList.contains("is-expanded"));
    }
    function moveStatusMapViewportToBody(){
      moveToPortal(statusMapViewportPortalState, el.statusMapViewport, document.body);
    }
    function restoreStatusMapViewportFromBody(){
      restoreFromPortal(statusMapViewportPortalState, el.statusMapViewport);
    }
    function restoreStatusMapViewportFromMobilePreview(){
      restoreFromPortal(mobileMapPreviewPortalState, el.statusMapViewport);
    }
    function restoreStatusMapViewportFromCameraPreview(){
      if(restoreFromPortal(cameraMapPreviewPortalState, el.statusMapViewport)){
        el.statusMapViewport.classList.remove("is-camera-map-mounted");
      }
    }
    function syncCameraMapPreviewMount(){
      syncDesktopMapFlightHud();
      if(!el.statusMapViewport || !el.cameraMapMount) return;
      const shouldMount = isDesktopLayout() &&
        document.body.classList.contains("flight-dashboard-view-active") &&
        document.body.classList.contains("camera-dashboard-default");
      if(shouldMount){
        if(statusMapViewportPortalState.mounted) return;
        restoreStatusMapViewportFromMobilePreview();
        if(cameraMapPreviewPortalState.mounted){
          if(el.statusMapViewport.parentNode !== el.cameraMapMount){
            el.cameraMapMount.appendChild(el.statusMapViewport);
          }
          scheduleStatusMapRefresh();
          return;
        }
        if(!moveToPortal(cameraMapPreviewPortalState, el.statusMapViewport, el.cameraMapMount)) return;
        el.statusMapViewport.classList.add("is-camera-map-mounted");
        scheduleStatusMapRefresh();
        requestAnimationFrame(()=>scheduleStatusMapRefresh());
        return;
      }
      restoreStatusMapViewportFromCameraPreview();
      scheduleStatusMapRefresh();
    }
    function syncMobileMapPreviewMount(){
      if(!el.statusMapViewport || !el.mobileMapPreviewMount) return;
      if(isDesktopLayout()){
        restoreStatusMapViewportFromMobilePreview();
        return;
      }
      if(statusMapViewportPortalState.mounted) return;
      if(cameraMapPreviewPortalState.mounted) return;
      const shouldMount = isMobileLayout() && document.body.classList.contains("dashboard-view-active");
      if(shouldMount){
        if(!moveToPortal(mobileMapPreviewPortalState, el.statusMapViewport, el.mobileMapPreviewMount)) return;
        scheduleStatusMapRefresh();
        requestAnimationFrame(()=>scheduleStatusMapRefresh());
        return;
      }
      restoreStatusMapViewportFromMobilePreview();
      scheduleStatusMapRefresh();
    }
    function updateStatusMapExpandedViewportBounds(){
      if(!el.statusMapViewport || !isStatusMapViewportExpanded()) return;
      el.statusMapViewport.style.setProperty("--status-map-expand-left", "0px");
      el.statusMapViewport.style.setProperty("--status-map-expand-top", "0px");
      el.statusMapViewport.style.setProperty("--status-map-expand-right", "0px");
      el.statusMapViewport.style.setProperty("--status-map-expand-bottom", "0px");

    }
    function syncStatusMapExpandButton(){
      if(!el.statusMapExpandBtn) return;
      const expanded = isStatusMapViewportExpanded();
      el.statusMapExpandBtn.textContent = expanded ? "↙ Close" : "⛶";
      el.statusMapExpandBtn.setAttribute("aria-expanded", expanded ? "true" : "false");
    }
    function setStatusMapViewportExpanded(on){
      if(!el.statusMapViewport) return;
      const next = !!on;
      if(next && isGyroViewportExpanded()){
        setGyroViewportExpanded(false);
      }
      if(next){
        moveStatusMapViewportToBody();
        if(isPhoneLandscapeLayout() || isDesktopLayout()){
          moveGyroViewportToBody();
        }
        if(!statusMapState.map){
          try{ initStatusMap(); }catch(e){}
        }
      }
      el.statusMapViewport.classList.toggle("is-expanded", next);
      document.documentElement.classList.toggle("status-map-expanded", next);
      syncDesktopMapFlightHud();
      if(next){
        updateStatusMapExpandedViewportBounds();
        syncExpandedHud();
      }else{
        if(statusMapState.hasLiveFix){
          statusMapSetMarker(statusMapState.lat, statusMapState.lon, {recenter:true});
        }
        el.statusMapViewport.style.removeProperty("--status-map-expand-left");
        el.statusMapViewport.style.removeProperty("--status-map-expand-top");
        el.statusMapViewport.style.removeProperty("--status-map-expand-right");
        el.statusMapViewport.style.removeProperty("--status-map-expand-bottom");
        restoreStatusMapViewportFromBody();
        if(gyroViewportPortalState.mounted && !isGyroViewportExpanded()){
          restoreGyroViewportFromBody();
        }
      }
      syncStatusMapInteractionMode();
      syncStatusMapExpandButton();
      syncGyroExpandButton();
      syncCameraMapPreviewMount();
      syncMobileMapPreviewMount();
      if(!next) syncCameraGyroPreviewMount();
      refreshStatusMapSize();
      scheduleStatusMapRefresh();
      if(next){
        scheduleStatusMapExpandedReflow();
      }
      if(isPhoneLandscapeLayout() || isDesktopLayout()){
        requestAnimationFrame(()=>{
          resizeGyroGl();
          renderGyroPreview();
        });
      }
    }
    function bindStatusMapViewportInteractions(){
      if(statusMapViewportBindingsReady || !el.statusMapViewport) return;
      el.statusMapViewport.addEventListener("click", (ev)=>{
        if(isStatusMapViewportExpanded()) return;
        if(document.documentElement.classList.contains("mobile-preview-offline") && isMobileLayout()){
          return;
        }
        if(isInteractiveViewportTarget(ev.target)) return;
        const target = ev.target instanceof Element ? ev.target : null;
        if(target && target.closest(".leaflet-control, .status-map-hud, .status-map-return-actions")) return;
        setStatusMapViewportExpanded(true);
      });
      if(el.statusMapExpandBtn){
        el.statusMapExpandBtn.addEventListener("click", (ev)=>{
          ev.preventDefault();
          ev.stopPropagation();
          setStatusMapViewportExpanded(!isStatusMapViewportExpanded());
        });
      }
      document.addEventListener("keydown", (ev)=>{
        if(!isStatusMapViewportExpanded()) return;
        if(ev.key === "Escape"){
          ev.preventDefault();
          setStatusMapViewportExpanded(false);
        }
      });
      syncStatusMapExpandButton();
      statusMapViewportBindingsReady = true;
    }
    function bindStatusMapControls(){
      if(statusMapState.uiBound) return;
      statusMapState.uiBound = true;
      if(el.statusMapRecenterBtn){
        el.statusMapRecenterBtn.addEventListener("click",(ev)=>{
          ev.preventDefault();
          resetStatusMapToHome();
        });
      }
      if(el.statusMapCopyBtn){
        el.statusMapCopyBtn.addEventListener("click", async (ev)=>{
          ev.preventDefault();
          if(!statusMapState.hasLiveFix){
            const prevNoGps = el.statusMapCopyBtn.textContent;
            el.statusMapCopyBtn.textContent = "No GPS";
            setTimeout(()=>{
              if(el.statusMapCopyBtn) el.statusMapCopyBtn.textContent = prevNoGps;
            }, 900);
            return;
          }
          const txt = formatStatusMapCoord(statusMapState.lat) + ", " + formatStatusMapCoord(statusMapState.lon);
          const ok = await copyTextSafe(txt);
          const prev = el.statusMapCopyBtn.textContent;
          el.statusMapCopyBtn.textContent = ok ? "✓ Copied" : "Copy failed";
          setTimeout(()=>{
            if(el.statusMapCopyBtn) el.statusMapCopyBtn.textContent = prev;
          }, 900);
        });
      }
    }
    function ensureStatusMapLeafletCss(){
      if(document.getElementById("statusMapLeafletCssFallback")) return;
      const link = document.createElement("link");
      link.id = "statusMapLeafletCssFallback";
      link.rel = "stylesheet";
      link.href = "vendor/leaflet/leaflet.css";
      document.head.appendChild(link);
    }
    function tryLoadStatusMapLeafletScript(){
      if(typeof window.L !== "undefined") return;
      if(statusMapState.leafletLoadInFlight) return;
      statusMapState.leafletLoadInFlight = true;
      statusMapState.leafletLoadFailed = false;
      const sources = [
        "vendor/leaflet/leaflet.js",
        "/vendor/leaflet/leaflet.js",
        "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"
      ];
      let idx = 0;
      const tryNext = ()=>{
        if(typeof window.L !== "undefined"){
          statusMapState.leafletLoadInFlight = false;
          statusMapState.leafletLoadFailed = false;
          initStatusMap();
          return;
        }
        if(idx >= sources.length){
          statusMapState.leafletLoadInFlight = false;
          statusMapState.leafletLoadFailed = true;
          setStatusMapTileOffline(true);
          updateStatusMapHud();
          return;
        }
        const src = sources[idx++];
        const script = document.createElement("script");
        script.src = src;
        script.async = true;
        script.onload = ()=>{
          tryNext();
        };
        script.onerror = ()=>{
          if(script.parentNode) script.parentNode.removeChild(script);
          tryNext();
        };
        document.head.appendChild(script);
      };
      tryNext();
    }
    function updateStatusMapHud(){
      if(!el.statusMapCoordText || !el.statusMapZoomText) return;
      if(statusMapState.hasLiveFix){
        el.statusMapCoordText.textContent = formatStatusMapCoord(statusMapState.lat) + " , " + formatStatusMapCoord(statusMapState.lon);
      }else{
        el.statusMapCoordText.textContent = "-- , --";
      }
      if(!statusMapState.map && typeof window.L === "undefined"){
        if(statusMapState.leafletLoadInFlight){
          el.statusMapZoomText.textContent = "map loading...";
        }else if(statusMapState.leafletLoadFailed){
          el.statusMapZoomText.textContent = "map unavailable";
        }else{
          el.statusMapZoomText.textContent = "zoom " + String(statusMapState.zoom);
        }
        return;
      }
      if(statusMapState.tileOffline){
        el.statusMapZoomText.textContent = "OFFLINE";
        return;
      }
      const zoomVal = (statusMapState.map && isFinite(statusMapState.map.getZoom())) ? statusMapState.map.getZoom() : statusMapState.zoom;
      el.statusMapZoomText.textContent = "zoom " + String(zoomVal);
    }
    function getStatusMapMissionName(){
      const mission = (selectedMotorName || (el.missionName && el.missionName.value) || "").trim();
      return mission || "NO MISSION";
    }
    function getStatusMapPopupMode(){
      if(flashLinkDisplayDataMode === "flight" || flashLinkDisplayDataMode === "daq"){
        return flashLinkDisplayDataMode;
      }
      const settingMode = (uiSettings && uiSettings.opMode) ? String(uiSettings.opMode).toLowerCase() : "";
      if(settingMode === "flight" || settingMode === "daq" || settingMode === "flash_link") return settingMode;
      if(document.documentElement.classList.contains("mode-daq")) return "daq";
      if(document.documentElement.classList.contains("mode-flight")) return "flight";
      if(document.documentElement.classList.contains("mode-flash-link")) return "flash_link";
      return "daq";
    }
    function normalizeOperationModeValue(raw){
      const mode = String(raw || "").trim().toLowerCase().replace(/[-\s]+/g, "_");
      if(mode === "flight") return "flight";
      if(mode === "flash_link" || mode === "flashlink" || mode === "link") return "flash_link";
      return "daq";
    }
    function normalizeDataModeValue(raw, fallback){
      const text = String(raw == null ? "" : raw).trim().toLowerCase().replace(/[-\s]+/g, "_");
      if(text === "flight" || text === "1" || text === "true" || text === "on") return "flight";
      if(text === "daq" || text === "0" || text === "false" || text === "off") return "daq";
      return arguments.length > 1 ? fallback : "daq";
    }
    function normalizeFlashLinkRole(raw){
      const role = String(raw || "").trim().toLowerCase().replace(/[-\s]+/g, "_");
      if(role === "ground" || role === "ground_station" || role === "station" || role === "gcs" || role === "1"){
        return "ground";
      }
      return "avionics";
    }
    function normalizeFlashLinkNodeId(raw){
      return Number(raw) === 2 ? 2 : 1;
    }
    function getSettingsOperationModeValue(){
      return normalizeOperationModeValue(uiSettings && uiSettings.opMode);
    }
    function getDisplayOperationModeValue(){
      if(flashLinkDisplayDataMode === "flight" || flashLinkDisplayDataMode === "daq") return flashLinkDisplayDataMode;
      return getSettingsOperationModeValue();
    }
    function setFlashLinkDisplayDataMode(mode){
      const next = (mode === "flight" || mode === "daq") ? mode : null;
      if(flashLinkDisplayDataMode === next) return;
      flashLinkDisplayDataMode = next;
      applySettingsToUI();
    }
    function isFlashLinkTransportActive(){
      return getSettingsOperationModeValue() === "flash_link" || flashLinkUiLinked || flashLinkUiRemoteValid;
    }
    function getOperationModeValue(){
      return normalizeOperationModeValue(getStatusMapPopupMode());
    }
    function isFlightModeUi(){
      return getStatusMapPopupMode() === "flight";
    }
    function getOperationModePanelTitle(){
      const mode = getOperationModeValue();
      if(mode === "flight") return "FLIGHT";
      if(mode === "flash_link") return "ALTIS INTELLIGENT LINK1";
      return "DAQ";
    }
    function getOperationModeToastLabel(mode){
      const normalized = normalizeOperationModeValue(mode);
      if(normalized === "flight") return t("opModeFlight");
      if(normalized === "flash_link") return t("opModeFlashLink");
      return t("opModeDaq");
    }
    function markOperationModeConfirmPending(mode){
      pendingOperationModeConfirm = {
        mode: normalizeOperationModeValue(mode),
        startedAt: Date.now()
      };
    }
    function isOperationModeConfirmPending(){
      if(!pendingOperationModeConfirm) return false;
      if((Date.now() - pendingOperationModeConfirm.startedAt) > 30000){
        pendingOperationModeConfirm = null;
        return false;
      }
      return true;
    }
    function confirmOperationModeFromBoard(mode){
      const actual = normalizeOperationModeValue(mode);
      lastConfirmedOperationMode = actual;
      if(!isOperationModeConfirmPending()) return false;
      const target = normalizeOperationModeValue(pendingOperationModeConfirm.mode);
      if(actual !== target) return false;
      pendingOperationModeConfirm = null;
      return true;
    }
    function buildOperationModeCommandPath(mode){
      const nextMode = normalizeOperationModeValue(mode);
      const role = normalizeFlashLinkRole(uiSettings && uiSettings.flashLinkRole);
      const dataMode = normalizeDataModeValue(uiSettings && uiSettings.flashLinkDataMode, "flight");
      const dataModePart = role === "avionics" ? ("&flash_link_data_mode=" + dataMode) : "";
      const nodePart = "&flash_link_node_id=" + normalizeFlashLinkNodeId(uiSettings && uiSettings.flashLinkNodeId);
      const stage2Part = "&flash_link_stage2_mode=" + ((uiSettings && uiSettings.flashLinkStage2Mode) ? 1 : 0);
      return "/set?op_mode=" + nextMode + "&flash_link_role=" + role + nodePart + stage2Part + dataModePart;
    }
    async function requestOperationModeChange(mode){
      const target = normalizeOperationModeValue(mode);
      const path = buildOperationModeCommandPath(target);
      const targetPattern = new RegExp("\\bOP_MODE=" + target.toUpperCase() + "(?:\\b|$)");
      if(simEnabled){
        return {ok:true, confirmed:true, reason:"SIM"};
      }

      if(serialConnected && serialWriter){
        const reply = await requestSerialCommandAck(
          path,
          (evt)=>{
            const message = String(evt.message || "").toUpperCase();
            return evt.kind === "ack" &&
              message.indexOf("STREAM=") === 0 &&
              targetPattern.test(message);
          },
          {timeoutMs:2400, writeTimeoutMs:900}
        );
        if(reply && reply.ok){
          return {ok:true, confirmed:true, reason:reply.message || "SERIAL_ACK"};
        }
        // The board can restart immediately after persisting a mode change.
        // In that narrow window the ACK may be lost even though the command
        // succeeded, so telemetry confirmation gets a short grace period.
        if(reply && reply.kind === "timeout"){
          return {ok:true, confirmed:false, reason:"SERIAL_ACK_PENDING"};
        }
        return {
          ok:false,
          confirmed:false,
          reason:(reply && (reply.message || reply.kind)) || "SERIAL_NO_REPLY"
        };
      }

      const reply = await requestBoardCommandHttp(path, 2800);
      return {
        ok:reply.ok,
        confirmed:reply.ok && targetPattern.test(reply.body.toUpperCase()),
        reason:reply.reason
      };
    }
    function waitForOperationModeConfirmation(mode, timeoutMs){
      const target = normalizeOperationModeValue(mode);
      const timeout = Math.max(500, Number(timeoutMs) || 8000);
      return new Promise((resolve)=>{
        const startedAt = Date.now();
        const poll = ()=>{
          if(lastConfirmedOperationMode === target){
            resolve(true);
            return;
          }
          if((Date.now() - startedAt) >= timeout){
            resolve(false);
            return;
          }
          setTimeout(poll, 100);
        };
        poll();
      });
    }
    async function applyOperationModeChange(mode){
      if(!uiSettings || operationModeChangeBusy) return false;
      const before = getSettingsOperationModeValue();
      const next = normalizeOperationModeValue(mode);
      if(before === next){
        applySettingsToUI();
        return true;
      }
      // The board starts again after a change of its mode, its role or its identity.
      if(refuseCommand(buildOperationModeCommandPath(next))){
        applySettingsToUI();
        return false;
      }

      operationModeChangeBusy = true;
      lastConfirmedOperationMode = null;
      markOperationModeConfirmPending(next);
      applySettingsToUI();
      showToast(getOperationModeToastLabel(next) + " 모드로 바꾸는 중입니다", "info", {
        key:"operation-mode-change",
        duration:3000
      });

      let result = null;
      let confirmed = false;
      try{
        result = await requestOperationModeChange(next);
        confirmed = !!(result && result.ok && result.confirmed);
        if(result && result.ok && !confirmed){
          confirmed = await waitForOperationModeConfirmation(next, 8000);
        }
        if(!confirmed){
          pendingOperationModeConfirm = null;
          uiSettings.opMode = before;
          
          saveSettings();
          showToast("보드 모드를 바꾸지 못했습니다\n기존 모드를 유지합니다. " +
            noticeReason(result && result.reason), "error", {
            key:"operation-mode-change",
            duration:5200
          });
          return false;
        }

        // Keep the target guard active across the restart boundary. A few old
        // telemetry frames can still be queued after the ACK; they must not
        // roll the UI back before the first frame from the new mode arrives.
        markOperationModeConfirmPending(next);
        lastConfirmedOperationMode = next;
        uiSettings.opMode = next;
        
        resetQuickFlightMetricsState();
        saveSettings();
        showToast(getOperationModeToastLabel(next) + " 모드로 바꿨습니다", "success", {
          key:"operation-mode-change",
          duration:3600
        });
        return true;
      }finally{
        operationModeChangeBusy = false;
        applySettingsToUI();
      }
    }
    function setFlashLinkEnabled(enabled){
      if(!uiSettings || operationModeChangeBusy) return;
      let next = enabled ? "flash_link" : null;
      if(!enabled){
        next = (flashLinkDisplayDataMode === "flight" || flashLinkDisplayDataMode === "daq")
          ? flashLinkDisplayDataMode
          : normalizeDataModeValue(uiSettings.flashLinkDataMode, "daq");
      }
      void applyOperationModeChange(next);
    }
    async function changeFlashLinkDataMode(mode){
      if(!uiSettings) return;
      const before = normalizeDataModeValue(uiSettings.flashLinkDataMode, "flight");
      const next = normalizeDataModeValue(mode, before);
      if(before === next) return;
      // Only the avionics board keeps this setting.
      if(normalizeFlashLinkRole(uiSettings.flashLinkRole) === "avionics"){
        const path = "/set?flash_link_data_mode=" + next;
        const result = await sendCommand({http:path, ser:path}, true);
        if(!result.ok){
          applySettingsToUI();
          if(!wasRefusalExplained(result)){
            showToast("무선 데이터 모드를 바꾸지 못했습니다\n" +
              noticeReason((result.httpResult && result.httpResult.reason) || result.reason), "error", {key:"flash-link-data-mode"});
          }
          return;
        }
      }
      uiSettings.flashLinkDataMode = next;
      saveSettings();
      applySettingsToUI();
      showToast("무선 데이터 모드를 바꿨습니다\n" + t(next === "flight" ? "flashLinkDataModeFlight" : "flashLinkDataModeDaq"), "info", {key:"flash-link-data-mode"});
    }
    function flashLinkRoleConfigKey(config){
      const cfg = config || {};
      const role = normalizeFlashLinkRole(cfg.role);
      return [
        role,
        normalizeFlashLinkNodeId(cfg.nodeId),
        role === "ground" && cfg.stage2Mode === true ? 1 : 0
      ].join("|");
    }
    function currentFlashLinkRoleConfig(){
      return {
        role:normalizeFlashLinkRole(uiSettings && uiSettings.flashLinkRole),
        nodeId:normalizeFlashLinkNodeId(uiSettings && uiSettings.flashLinkNodeId),
        stage2Mode:!!(uiSettings && uiSettings.flashLinkStage2Mode)
      };
    }
    function isFlashLinkRoleConfigOpen(){
      return !!(el.flashLinkRoleConfigOverlay &&
        !el.flashLinkRoleConfigOverlay.classList.contains("hidden"));
    }
    function currentFlashLinkIdentitySerial(){
      return String(
        (flashLinkDeviceState && flashLinkDeviceState.board_sn) ||
        "--"
      );
    }
    function isFlashLinkIdentityResetOpen(){
      return !!(el.flashLinkIdentityResetOverlay &&
        !el.flashLinkIdentityResetOverlay.classList.contains("hidden"));
    }
    function updateFlashLinkRoleAccessUi(){
      if(!el.flashLinkRoleAccessBtn) return;
      const cfg = currentFlashLinkRoleConfig();
      el.flashLinkRoleAccessBtn.textContent = cfg.role === "ground"
        ? ("지상국 · " + (cfg.stage2Mode ? "2단 운용" : "1단 전용"))
        : ("에비오닉스 · STAGE " + cfg.nodeId);
      el.flashLinkRoleAccessBtn.disabled = flashLinkRoleConfigBusy;
      el.flashLinkRoleAccessBtn.setAttribute("aria-busy", flashLinkRoleConfigBusy ? "true" : "false");
    }
    function showFlashLinkRolePhysicalButtonHint(){
      if(el.flashLinkRoleAccessHint){
        el.flashLinkRoleAccessHint.textContent =
          "보드 물리 버튼을 6회 누른 뒤 길게 누르면 변경 창이 열립니다.";
      }
      showToast(
        "보드 역할이 잠겨 있습니다\n보드의 버튼을 6번 누른 뒤 길게 누르세요.",
        "info",
        {key:"flash-link-role-hardware-unlock", duration:4200}
      );
    }
    function handleFlashLinkRoleHardwareUnlock(data, isReplaySample){
      if(isReplaySample || simEnabled || !data) return;
      const seq = Math.max(0, Math.floor(Number(data.role_config_unlock_seq) || 0));
      const active = Number(data.role_config_unlock_active) !== 0;
      if(!active){
        flashLinkRoleUnlockLatched = false;
        return;
      }
      if(seq <= 0 || (flashLinkRoleUnlockLatched && seq === flashLinkRoleUnlockLastSeq)) return;
      flashLinkRoleUnlockLastSeq = seq;
      flashLinkRoleUnlockLatched = true;
      if(isFirmwareUpdateOpen()) return;
      if(flashLinkRoleConfigBusy || isFlashLinkRoleConfigOpen()) return;
      if(el.flashLinkRoleAccessHint){
        el.flashLinkRoleAccessHint.textContent = "물리 버튼 인증 완료 · 설정을 확인한 뒤 적용하세요.";
      }
      const pendingDraft = flashLinkRolePendingHardwareDraft;
      flashLinkRolePendingHardwareDraft = null;
      openFlashLinkRoleConfigModal(pendingDraft || undefined);
    }
    function syncFlashLinkRoleConfigModal(){
      if(!flashLinkRoleConfigDraft) return;
      const draft = flashLinkRoleConfigDraft;
      if(el.flashLinkRoleDraftButtons){
        markActiveButtons(el.flashLinkRoleDraftButtons, (button)=>button.dataset.flRoleDraft === draft.role, "aria-pressed");
        el.flashLinkRoleDraftButtons.forEach((button)=>{
          button.disabled = flashLinkRoleConfigBusy;
        });
      }
      if(el.flashLinkNodeDraftButtons){
        markActiveButtons(el.flashLinkNodeDraftButtons, (button)=>normalizeFlashLinkNodeId(button.dataset.flNodeDraft) === draft.nodeId, "aria-pressed");
        el.flashLinkNodeDraftButtons.forEach((button)=>{
          button.disabled = flashLinkRoleConfigBusy;
        });
      }
      if(el.flashLinkRoleGroundPanel) el.flashLinkRoleGroundPanel.hidden = draft.role !== "ground";
      if(el.flashLinkRoleAvionicsPanel) el.flashLinkRoleAvionicsPanel.hidden = draft.role !== "avionics";
      if(el.flashLinkStage2ModePill){
        el.flashLinkStage2ModePill.textContent = draft.stage2Mode ? "ON" : "OFF";
        el.flashLinkStage2ModePill.classList.toggle("is-on", draft.stage2Mode);
        el.flashLinkStage2ModePill.classList.toggle("is-off", !draft.stage2Mode);
        el.flashLinkStage2ModePill.disabled = flashLinkRoleConfigBusy;
      }
      if(el.flashLinkRoleConfigSummary){
        el.flashLinkRoleConfigSummary.textContent = draft.role === "ground"
          ? (draft.stage2Mode
              ? "적용 후 지상국은 STAGE 1 중계와 STAGE 2 직결 백업을 사용합니다."
              : "적용 후 지상국은 STAGE 1 전용 100Hz 모드로 동작합니다.")
          : ("적용 후 이 보드는 STAGE " + draft.nodeId + " 에비오닉스로 동작합니다.");
      }
      const serialText = currentFlashLinkIdentitySerial();
      if(el.flashLinkIdentitySerial){
        el.flashLinkIdentitySerial.textContent = "S/N · " + serialText;
      }
      if(el.flashLinkIdentityResetSerial){
        el.flashLinkIdentityResetSerial.textContent = serialText;
      }
      if(el.flashLinkIdentityResetBtn){
        el.flashLinkIdentityResetBtn.disabled =
          flashLinkRoleConfigBusy || flashLinkIdentityResetBusy;
      }
      if(el.flashLinkRoleConfigApply){
        el.flashLinkRoleConfigApply.disabled = flashLinkRoleConfigBusy;
        el.flashLinkRoleConfigApply.textContent = flashLinkRoleConfigBusy ? "적용 확인 중…" : "적용";
      }
      if(el.flashLinkRoleConfigCancel) el.flashLinkRoleConfigCancel.disabled = flashLinkRoleConfigBusy;
      if(el.flashLinkRoleConfigClose) el.flashLinkRoleConfigClose.disabled = flashLinkRoleConfigBusy;
    }
    function openFlashLinkRoleConfigModal(options){
      if(flashLinkRoleConfigBusy || !el.flashLinkRoleConfigOverlay) return;
      const initial = Object.assign(currentFlashLinkRoleConfig(), options || {});
      flashLinkRoleConfigDraft = {
        role:normalizeFlashLinkRole(initial.role),
        nodeId:normalizeFlashLinkNodeId(initial.nodeId),
        stage2Mode:initial.stage2Mode === true
      };
      syncFlashLinkRoleConfigModal();
      setOverlayVisible(el.flashLinkRoleConfigOverlay, true);
      void refreshFlashLinkDevices(false).then(()=>{
        if(isFlashLinkRoleConfigOpen()) syncFlashLinkRoleConfigModal();
      });
      requestAnimationFrame(()=>{
        const active = el.flashLinkRoleConfigOverlay.querySelector(".flash-role-segment .is-active");
        if(active) active.focus({preventScroll:true});
      });
    }
    function closeFlashLinkRoleConfigModal(){
      if(flashLinkRoleConfigBusy) return;
      setOverlayVisible(el.flashLinkRoleConfigOverlay, false);
      flashLinkRoleConfigDraft = null;
      if(el.flashLinkRoleAccessHint){
        el.flashLinkRoleAccessHint.textContent =
          "보드 물리 버튼을 6회 누른 뒤 길게 누르면 변경 창이 열립니다.";
      }
    }
    function openFlashLinkIdentityResetModal(){
      if(flashLinkRoleConfigBusy || flashLinkIdentityResetBusy ||
          !isFlashLinkRoleConfigOpen() || !el.flashLinkIdentityResetOverlay) {
        return;
      }
      const serialText = currentFlashLinkIdentitySerial();
      if(el.flashLinkIdentityResetSerial){
        el.flashLinkIdentityResetSerial.textContent = serialText;
      }
      setOverlayVisible(el.flashLinkIdentityResetOverlay, true);
      requestAnimationFrame(()=>{
        if(el.flashLinkIdentityResetCancel){
          el.flashLinkIdentityResetCancel.focus({preventScroll:true});
        }
      });
    }
    function closeFlashLinkIdentityResetModal(){
      if(flashLinkIdentityResetBusy) return;
      setOverlayVisible(el.flashLinkIdentityResetOverlay, false);
    }
    function syncFlashLinkIdentityResetBusy(){
      if(el.flashLinkIdentityResetClose){
        el.flashLinkIdentityResetClose.disabled = flashLinkIdentityResetBusy;
      }
      if(el.flashLinkIdentityResetCancel){
        el.flashLinkIdentityResetCancel.disabled = flashLinkIdentityResetBusy;
      }
      if(el.flashLinkIdentityResetConfirm){
        el.flashLinkIdentityResetConfirm.disabled = flashLinkIdentityResetBusy;
        el.flashLinkIdentityResetConfirm.textContent =
          flashLinkIdentityResetBusy ? "초기화 중…" : "초기화 후 재부팅";
      }
      if(el.flashLinkIdentityResetBtn){
        el.flashLinkIdentityResetBtn.disabled =
          flashLinkRoleConfigBusy || flashLinkIdentityResetBusy;
      }
    }
    async function requestFlashLinkIdentityReset(){
      const path = "/identity/reset?confirm=RESET";
      if(simEnabled) return {ok:true, reason:"SIM"};
      if(serialConnected && serialWriter){
        const reply = await requestSerialCommandAck(
          path,
          (evt)=>evt.kind === "ack" &&
            String(evt.message || "").toUpperCase().includes("IDENTITY_RESET"),
          {timeoutMs:3000, writeTimeoutMs:1000}
        );
        return {
          ok:!!(reply && reply.ok),
          reason:(reply && (reply.message || reply.kind)) || "SERIAL_NO_REPLY"
        };
      }
      const {ok, reason} = await requestBoardCommandHttp(path, 3500);
      return {ok, reason};
    }
    async function resetFlashLinkIdentity(){
      if(flashLinkIdentityResetBusy || refuseCommand("/identity/reset")) return false;
      flashLinkIdentityResetBusy = true;
      syncFlashLinkIdentityResetBusy();
      showToast("기기 번호와 연결 정보를 지우는 중입니다", "info", {
        key:"flash-link-identity-reset",
        duration:3200
      });
      try{
        const result = await requestFlashLinkIdentityReset();
        if(!result.ok){
          showToast(
            "기기 번호를 지우지 못했습니다\n" + noticeReason(result.reason),
            "error",
            {key:"flash-link-identity-reset", duration:5200}
          );
          return false;
        }
        flashLinkDeviceState = null;
        setOverlayVisible(el.flashLinkIdentityResetOverlay, false);
        setOverlayVisible(el.flashLinkRoleConfigOverlay, false);
        flashLinkRoleConfigDraft = null;
        showToast(
          "기기 번호와 연결 정보를 지웠습니다\n보드가 다시 켜지면 새 번호가 만들어집니다.",
          "success",
          {key:"flash-link-identity-reset", duration:5200}
        );
        return true;
      }finally{
        flashLinkIdentityResetBusy = false;
        syncFlashLinkIdentityResetBusy();
      }
    }
    function buildFlashLinkRoleConfigPath(config){
      const cfg = config || currentFlashLinkRoleConfig();
      const role = normalizeFlashLinkRole(cfg.role);
      const dataMode = normalizeDataModeValue(uiSettings && uiSettings.flashLinkDataMode, "flight");
      const dataModePart = role === "avionics" ? ("&flash_link_data_mode=" + dataMode) : "";
      const stage2ModePart = role === "ground"
        ? ("&flash_link_stage2_mode=" + (cfg.stage2Mode ? 1 : 0))
        : "";
      return "/set?flash_link_role=" + role +
        "&flash_link_node_id=" + normalizeFlashLinkNodeId(cfg.nodeId) +
        stage2ModePart +
        dataModePart;
    }
    async function requestFlashLinkRoleConfigApply(config){
      const cfg = config || currentFlashLinkRoleConfig();
      const path = buildFlashLinkRoleConfigPath(cfg);
      const roleToken = "FLASH_LINK_ROLE=" + cfg.role.toUpperCase();
      const nodeToken = "FLASH_LINK_NODE=" + normalizeFlashLinkNodeId(cfg.nodeId);
      const stageToken = "FLASH_LINK_STAGE2_MODE=" + (cfg.stage2Mode ? 1 : 0);
      const confirms = (message)=>{
        const text = String(message || "").toUpperCase();
        return text.includes(roleToken) && text.includes(nodeToken) &&
          (cfg.role !== "ground" || text.includes(stageToken));
      };
      if(simEnabled) return {ok:true, confirmed:true, reason:"SIM"};
      if(serialConnected && serialWriter){
        const reply = await requestSerialCommandAck(
          path,
          (evt)=>evt.kind === "ack" && confirms(evt.message),
          {timeoutMs:3000, writeTimeoutMs:1000}
        );
        if(reply && reply.ok) return {ok:true, confirmed:true, reason:reply.message || "SERIAL_ACK"};
        if(reply && reply.kind === "timeout") return {ok:true, confirmed:false, reason:"SERIAL_ACK_PENDING"};
        return {ok:false, confirmed:false, reason:(reply && (reply.message || reply.kind)) || "SERIAL_NO_REPLY"};
      }
      const reply = await requestBoardCommandHttp(path, 3200);
      return {ok:reply.ok, confirmed:reply.ok && confirms(reply.body), reason:reply.reason};
    }
    function waitForFlashLinkRoleConfigConfirmation(config, timeoutMs){
      const key = flashLinkRoleConfigKey(config);
      const timeout = Math.max(500, Number(timeoutMs) || 8500);
      return new Promise((resolve)=>{
        const startedAt = Date.now();
        const poll = ()=>{
          if(flashLinkRoleConfigLastConfirmedKey === key){
            resolve(true);
            return;
          }
          if(Date.now() - startedAt >= timeout){
            resolve(false);
            return;
          }
          setTimeout(poll, 100);
        };
        poll();
      });
    }
    async function applyFlashLinkRoleConfiguration(config, options){
      if(!uiSettings || flashLinkRoleConfigBusy) return false;
      const before = currentFlashLinkRoleConfig();
      const requested = Object.assign({}, config || flashLinkRoleConfigDraft || before);
      const next = {
        role:normalizeFlashLinkRole(requested.role),
        nodeId:normalizeFlashLinkNodeId(requested.nodeId),
        stage2Mode:requested.stage2Mode === true
      };
      if(flashLinkRoleConfigKey(before) === flashLinkRoleConfigKey(next)){
        closeFlashLinkRoleConfigModal();
        hideFlashLinkStage2MismatchPrompt(true);
        return true;
      }
      if(refuseCommand(buildFlashLinkRoleConfigPath(next))) return false;
      flashLinkRoleConfigBusy = true;
      flashLinkRoleConfigLastConfirmedKey = "";
      if(el.flashLinkStage2MismatchApply){
        el.flashLinkStage2MismatchApply.disabled = true;
        el.flashLinkStage2MismatchApply.textContent = "적용 확인 중…";
      }
      if(el.flashLinkStage2MismatchCancel) el.flashLinkStage2MismatchCancel.disabled = true;
      syncFlashLinkRoleConfigModal();
      showToast("보드 역할을 바꾸는 중입니다", "info", {key:"flash-link-role-config", duration:3200});
      let result = null;
      let confirmed = false;
      try{
        result = await requestFlashLinkRoleConfigApply(next);
        confirmed = !!(result && result.ok && result.confirmed);
        if(result && result.ok && !confirmed){
          confirmed = await waitForFlashLinkRoleConfigConfirmation(next, 8500);
        }
        if(!confirmed){
          showToast(
            "보드 역할을 바꾸지 못했습니다\n기존 설정을 유지합니다. " +
              noticeReason(result && result.reason),
            "error",
            {key:"flash-link-role-config", duration:5200}
          );
          return false;
        }
        uiSettings.flashLinkRole = next.role;
        uiSettings.flashLinkNodeId = next.nodeId;
        uiSettings.flashLinkStage2Mode = next.stage2Mode;
        flashLinkUiRole = next.role;
        flashLinkUiNodeId = next.nodeId;
        flashLinkUiStage2Mode = next.stage2Mode;
        if(!next.stage2Mode){
          flashLinkStage2Connected = false;
          cameraHudStageSwitchLatched = false;
          setAutomaticActiveStage(1, "STAGE 1 ONLY");
        }
        saveSettings();
        if(next.role === "ground" && next.stage2Mode){
          flashLinkStage2MismatchSuppressUntil = Date.now() + 15000;
        }
        showToast(
          next.role === "ground"
            ? ("지상국으로 설정했습니다\n" + (next.stage2Mode ? "1단과 2단을 함께 운용합니다." : "1단만 운용합니다."))
            : (next.nodeId + "단 기체 보드로 설정했습니다"),
          "success",
          {key:"flash-link-role-config", duration:3800}
        );
        if(next.role === "ground") setTimeout(()=>{ void refreshFlashLinkDevices(false); }, 700);
        return true;
      }finally{
        flashLinkRoleConfigBusy = false;
        if(el.flashLinkStage2MismatchApply){
          el.flashLinkStage2MismatchApply.disabled = false;
          el.flashLinkStage2MismatchApply.textContent = "2단 운용 적용";
        }
        if(el.flashLinkStage2MismatchCancel) el.flashLinkStage2MismatchCancel.disabled = false;
        applySettingsToUI();
        updateStageTelemetryDashboard();

        if(confirmed){
          setOverlayVisible(el.flashLinkRoleConfigOverlay, false);
          flashLinkRoleConfigDraft = null;
          hideFlashLinkStage2MismatchPrompt(true);
        }else{
          syncFlashLinkRoleConfigModal();
        }
        if(options && options.fromMismatch && !confirmed){
          flashLinkStage2MismatchDismissed = false;
        }
      }
    }
    function showFlashLinkStage2MismatchPrompt(){
      if(!el.flashLinkStage2MismatchOverlay || flashLinkStage2MismatchDismissed || flashLinkRoleConfigBusy) return;
      if(isFlashLinkRoleConfigOpen()) return;
      setOverlayVisible(el.flashLinkStage2MismatchOverlay, true);
    }
    function hideFlashLinkStage2MismatchPrompt(resetDetection){
      setOverlayVisible(el.flashLinkStage2MismatchOverlay, false);
      if(resetDetection){
        flashLinkStage2MismatchDetected = false;
        flashLinkStage2MismatchDismissed = false;
      }
    }
    function updateFlashLinkStage2MismatchDetection(detected){
      const mismatch = normalizeFlashLinkRole(flashLinkUiRole) === "ground" &&
        !flashLinkUiStage2Mode &&
        detected === true;
      if(!mismatch){
        if(flashLinkUiStage2Mode) flashLinkStage2MismatchSuppressUntil = 0;
        flashLinkStage2MismatchDetected = false;
        flashLinkStage2MismatchDismissed = false;
        hideFlashLinkStage2MismatchPrompt(false);
        return;
      }
      if(Date.now() < flashLinkStage2MismatchSuppressUntil) return;
      if(!flashLinkStage2MismatchDetected){
        flashLinkStage2MismatchDetected = true;
        flashLinkStage2MismatchDismissed = false;
      }
      showFlashLinkStage2MismatchPrompt();
    }
    let flashLinkDeviceState = null;
    let flashLinkDeviceRequestBusy = false;
    function parseFlashLinkDevicePayload(raw){
      if(raw && typeof raw === "object") return raw;
      const text = String(raw || "").trim();
      const begin = text.indexOf("{");
      if(begin < 0) return null;
      try{
        return JSON.parse(text.slice(begin));
      }catch(_e){
        return null;
      }
    }
    async function requestFlashLinkDeviceApi(path, serialAckPrefix){
      if(serialConnected && serialWriter){
        const prefix = String(serialAckPrefix || "").toUpperCase();
        const reply = await requestSerialCommandAck(
          path,
          (evt)=>String(evt.message || "").toUpperCase().indexOf(prefix) === 0,
          {timeoutMs:1800, writeTimeoutMs:900}
        );
        if(!reply || !reply.ok){
          throw new Error((reply && (reply.message || reply.kind)) || "SERIAL_NO_REPLY");
        }
        return parseFlashLinkDevicePayload(reply.message);
      }
      const url = (getApiBaseForCommands() || "") + path;
      return await withRequestTimeout(2400, async (limit)=>{
        const response = await fetch(url, Object.assign({cache:"no-cache"}, limit));
        const text = await response.text();
        if(!response.ok) throw new Error(text || ("HTTP " + response.status));
        return parseFlashLinkDevicePayload(text);
      });
    }
    function createFlashLinkBindingButton(label, className, onClick){
      const button = document.createElement("button");
      button.type = "button";
      button.className = className;
      button.textContent = label;
      button.addEventListener("click", onClick);
      return button;
    }
    function renderFlashLinkDevices(payload){
      if(!payload || Number(payload.ok) === 0) return;
      flashLinkDeviceState = payload;
      if(el.flashLinkGroundSerial){
        el.flashLinkGroundSerial.textContent = "GROUND S/N · " + String(payload.board_sn || "--");
      }
      const bindings = Array.isArray(payload.bindings) ? payload.bindings : [];
      if(el.flashLinkBindingSlots){
        el.flashLinkBindingSlots.replaceChildren();
        [1, 2].forEach((nodeId)=>{
          const binding = bindings.find((item)=>Number(item && item.node) === nodeId) || {};
          const row = document.createElement("div");
          row.className = "flash-link-binding-row" + (Number(binding.bound) ? "" : " is-empty");
          row.dataset.bindingNode = String(nodeId);
          const stage = document.createElement("span");
          stage.className = "flash-link-binding-stage";
          stage.textContent = "STAGE " + nodeId;
          const serial = document.createElement("span");
          serial.className = "flash-link-binding-sn mono";
          serial.textContent = Number(binding.bound) ? String(binding.sn || "--") : "등록되지 않음";
          const status = document.createElement("span");
          status.className = "flash-link-binding-state" + (Number(binding.connected) ? " is-online" : "");
          status.textContent = Number(binding.bound)
            ? (Number(binding.connected) ? "LINKED" : "STANDBY")
            : "EMPTY";
          row.append(stage, serial, status);
          if(Number(binding.bound)){
            row.append(createFlashLinkBindingButton("삭제", "flash-link-binding-remove", ()=>{
              void changeFlashLinkBinding("unbind", nodeId, "");
            }));
          }
          el.flashLinkBindingSlots.append(row);
        });
      }
      if(!el.flashLinkDeviceList) return;
      el.flashLinkDeviceList.replaceChildren();
      const devices = Array.isArray(payload.devices) ? payload.devices : [];
      if(!devices.length){
        const empty = document.createElement("div");
        empty.className = "flash-link-device-empty";
        empty.textContent = "검색된 에비오닉스가 없습니다. 보드의 A.I LINK 상태를 확인하세요.";
        el.flashLinkDeviceList.append(empty);
        return;
      }
      devices.forEach((device)=>{
        const nodeId = Number(device && device.node) === 2 ? 2 : 1;
        const row = document.createElement("div");
        row.className = "flash-link-device-row";
        const meta = document.createElement("div");
        meta.className = "flash-link-device-meta";
        const title = document.createElement("strong");
        title.textContent = "STAGE " + nodeId;
        const serial = document.createElement("span");
        serial.className = "mono";
        serial.textContent = String(device.sn || "--");
        const detail = document.createElement("small");
        detail.textContent = (Number(device.relayed) ? "RELAY" : "DIRECT") +
          " · " + Math.max(0, Math.round(Number(device.hz) || 0)) + " Hz";
        meta.append(title, serial, detail);
        row.append(meta);
        row.append(createFlashLinkBindingButton(
          Number(device.bound) ? "등록됨" : "등록",
          "flash-link-device-bind" + (Number(device.bound) ? " is-bound" : ""),
          ()=>{
            if(!Number(device.bound)){
              void changeFlashLinkBinding("bind", nodeId, String(device.sn || ""));
            }
          }
        ));
        el.flashLinkDeviceList.append(row);
      });
    }
    async function refreshFlashLinkDevices(showFeedback){
      if(flashLinkDeviceRequestBusy) return false;
      flashLinkDeviceRequestBusy = true;
      if(el.flashLinkScanBtn){
        el.flashLinkScanBtn.disabled = true;
        el.flashLinkScanBtn.textContent = "검색 중…";
      }
      try{
        const payload = await requestFlashLinkDeviceApi(
          "/flash_link/devices",
          "FLASH_LINK_DEVICES"
        );
        if(!payload) throw new Error("INVALID_DEVICE_LIST");
        renderFlashLinkDevices(payload);
        if(showFeedback) showToast("주변 기기 목록을 새로 불러왔습니다", "success");
        return true;
      }catch(err){
        if(showFeedback){
          showToast("주변 기기를 찾지 못했습니다\n" +
            noticeReason(err && err.message), "error");
        }
        return false;
      }finally{
        flashLinkDeviceRequestBusy = false;
        if(el.flashLinkScanBtn){
          el.flashLinkScanBtn.disabled = false;
          el.flashLinkScanBtn.textContent = "주변 기기 찾기";
        }
      }
    }
    async function changeFlashLinkBinding(action, nodeId, serial){
      if(flashLinkDeviceRequestBusy || refuseInSimulation("기기 등록을")) return false;
      if(refuseCommand("/flash_link/" + action)) return false;
      const path = action === "bind"
        ? ("/flash_link/bind?node=" + nodeId + "&sn=" + encodeURIComponent(serial))
        : ("/flash_link/unbind?node=" + nodeId);
      flashLinkDeviceRequestBusy = true;
      try{
        if(serialConnected && serialWriter){
          const prefix = action === "bind" ? "FLASH_LINK_BIND" : "FLASH_LINK_UNBIND";
          const reply = await requestSerialCommandAck(
            path,
            (evt)=>String(evt.message || "").toUpperCase().indexOf(prefix) === 0,
            {timeoutMs:1800, writeTimeoutMs:900}
          );
          if(!reply || !reply.ok){
            throw new Error((reply && (reply.message || reply.kind)) || "SERIAL_NO_REPLY");
          }
        }else{
          const reply = await requestBoardCommandHttp(path, 2400);
          if(!reply.ok) throw new Error(reply.reason);
        }
        showToast(
          nodeId + "단" + (action === "bind" ? " 기기를 등록했습니다" : " 기기 등록을 지웠습니다"),
          "success"
        );
        flashLinkDeviceRequestBusy = false;
        return await refreshFlashLinkDevices(false);
      }catch(err){
        showToast("기기 등록을 바꾸지 못했습니다\n" +
          noticeReason(err && err.message), "error");
        return false;
      }finally{
        flashLinkDeviceRequestBusy = false;
      }
    }
    function updateFlashLinkChartTabs(){
      markActiveButtons(el.flashLinkChartTabs, (tab)=>tab.dataset.flChartMetric === flashLinkChartMetric);
    }
    function updateDashboardSectionTabs(){
      markActiveButtons(el.dashboardSectionTabs, (tab)=>tab.dataset.dashboardSection === dashboardSectionView);
      const communicationActive = dashboardSectionView === "communication";
      document.body.classList.toggle("dashboard-communication-active", communicationActive);
      (el.dashboardTelemetryRows || []).forEach((row)=>{
        row.classList.toggle("hidden", communicationActive);
      });
      if(el.dashboardCommunicationCard){
        el.dashboardCommunicationCard.classList.toggle("hidden", !communicationActive);
      }
      scheduleFlashLinkChartRender();
    }
    function setDashboardSectionView(view){
      dashboardSectionView = view === "communication" ? "communication" : "telemetry";
      updateDashboardSectionTabs();
      if(dashboardSectionView === "communication"){
        setDesktopControlDrawerOpen(false);
        syncDashboardCommunicationUi();
        requestAnimationFrame(()=>{
          scheduleFlashLinkChartRender();
        });
      }else{
        requestAnimationFrame(()=>{
          refreshChartLayout();
          redrawCharts();
        });
      }
    }
    function setFlashLinkChartMetric(metric, persist){
      const next = (metric === "loss" || metric === "hz") ? metric : "rssi";
      flashLinkChartMetric = next;
      updateFlashLinkChartTabs();
      if(persist !== false){
        try{ localStorage.setItem(FLASH_LINK_CHART_STORAGE_KEY, next); }catch(_e){}
      }
      scheduleFlashLinkChartRender();
    }
    function updateDashboardStageLinkChartTabs(stageId){
      const id = Number(stageId) === 2 ? 2 : 1;
      const metric = dashboardStageLinkChartMetrics[id];
      const stageTabs = Array.from(el.dashboardStageLinkMetricButtons || [])
        .filter((tab)=>Number(tab.dataset.stageId) === id);
      markActiveButtons(stageTabs, (tab)=>tab.dataset.dashboardStageLinkMetric === metric);
    }
    function setDashboardStageLinkChartMetric(stageId, metric){
      const id = Number(stageId) === 2 ? 2 : 1;
      dashboardStageLinkChartMetrics[id] =
        (metric === "loss" || metric === "hz") ? metric : "rssi";
      updateDashboardStageLinkChartTabs(id);
      scheduleFlashLinkChartRender();
    }
    function recordDashboardStageLinkChartSample(stageId, sample){
      const id = Number(stageId);
      if(id !== 1 && id !== 2) return;
      const now = Date.now();
      const source = sample || {};
      const rssi = readFirstFiniteLinkMetric(
        source.stage_rssi_dbm, source.fl_rssi_dbm, source.flash_link_rssi_dbm
      );
      const rssiAgeMs = readFirstFiniteLinkMetric(
        source.stage_rssi_age_ms, source.fl_rssi_age_ms, source.flash_link_rssi_age_ms
      );
      const lossPermille = readFirstFiniteLinkMetric(
        source.stage_loss_permille, source.fl_loss_permille, source.flash_link_loss_permille
      );
      const rxHz = readFirstFiniteLinkMetric(
        source.stage_rx_hz, source.fl_rx_hz, source.flash_link_rx_hz
      );
      const samples = dashboardStageLinkChartSamples[id];
      const nextSample = {
        time:now,
        rssi:isFinite(rssi) && rssi > -126 &&
          (!isFinite(rssiAgeMs) || rssiAgeMs <= 6000) ? rssi : null,
        loss:isFinite(lossPermille) ? Math.max(0, lossPermille) / 10 : null,
        hz:isFinite(rxHz) ? Math.max(0, rxHz) : null
      };
      if(dashboardStageLinkChartLastSampleMs[id] > 0 &&
         (now - dashboardStageLinkChartLastSampleMs[id]) < FLASH_LINK_CHART_SAMPLE_MS){
        // Stage telemetry and the A.I LINK status can describe the same radio
        // interval through separate transports. Merge them into one slot so
        // an earlier empty relay snapshot cannot suppress a later valid RSSI.
        const current = samples[samples.length - 1];
        let changed = false;
        if(current){
          ["rssi", "loss", "hz"].forEach((key)=>{
            if(nextSample[key] != null && isFinite(Number(nextSample[key])) &&
               current[key] !== nextSample[key]){
              current[key] = nextSample[key];
              changed = true;
            }
          });
          if(changed) scheduleFlashLinkChartRender();
          return;
        }
      }
      dashboardStageLinkChartLastSampleMs[id] = now;
      samples.push(nextSample);
      const cutoff = now - FLASH_LINK_CHART_WINDOW_MS - 1000;
      while(samples.length && samples[0].time < cutoff) samples.shift();
      if(samples.length > FLASH_LINK_CHART_MAX_POINTS){
        samples.splice(0, samples.length - FLASH_LINK_CHART_MAX_POINTS);
      }
      scheduleFlashLinkChartRender();
    }
    function recordFlashLinkChartSample(sample){
      const now = Date.now();
      if(flashLinkChartLastSampleMs > 0 &&
         (now - flashLinkChartLastSampleMs) < FLASH_LINK_CHART_SAMPLE_MS){
        return;
      }
      flashLinkChartLastSampleMs = now;
      const rssi = readFirstFiniteLinkMetric(sample && sample.rssi);
      const loss = readFirstFiniteLinkMetric(sample && sample.loss);
      const hz = readFirstFiniteLinkMetric(sample && sample.hz);
      flashLinkChartSamples.push({
        time:now,
        rssi:isFinite(rssi) ? rssi : null,
        loss:isFinite(loss) ? Math.max(0, loss) : null,
        hz:isFinite(hz) ? Math.max(0, hz) : null
      });
      const cutoff = now - FLASH_LINK_CHART_WINDOW_MS - 1000;
      while(flashLinkChartSamples.length && flashLinkChartSamples[0].time < cutoff){
        flashLinkChartSamples.shift();
      }
      if(flashLinkChartSamples.length > FLASH_LINK_CHART_MAX_POINTS){
        flashLinkChartSamples.splice(0, flashLinkChartSamples.length - FLASH_LINK_CHART_MAX_POINTS);
      }
      scheduleFlashLinkChartRender();
    }
    function scheduleFlashLinkChartRender(){
      if(flashLinkChartRaf) return;
      flashLinkChartRaf = requestAnimationFrame(()=>{
        flashLinkChartRaf = 0;
        drawFlashLinkQualityChart();
      });
    }
    function drawFlashLinkQualityChart(){
      const now = Date.now();
      const cutoff = now - FLASH_LINK_CHART_WINDOW_MS;
      const samples = flashLinkChartSamples.filter((sample)=>sample.time >= cutoff);
      const singleStage = isSingleStageMission();
      const definition = getFlashLinkChartDefinition(flashLinkChartMetric, samples, singleStage);
      drawFlashLinkQualityChartTarget(
        el.flashLinkQualityChart,
        el.flashLinkChartValue,
        samples,
        definition,
        now
      );
      [1, 2].forEach((stageId)=>{
        const stageSamples = dashboardStageLinkChartSamples[stageId]
          .filter((sample)=>sample.time >= cutoff);
        const stageDefinition = getFlashLinkChartDefinition(
          dashboardStageLinkChartMetrics[stageId],
          stageSamples,
          singleStage
        );
        drawFlashLinkQualityChartTarget(
          stageId === 1
            ? el.dashboardStage1LinkQualityChart
            : el.dashboardStage2LinkQualityChart,
          stageId === 1
            ? el.dashboardStage1LinkChartValue
            : el.dashboardStage2LinkChartValue,
          stageSamples,
          stageDefinition,
          now
        );
      });
    }
    function initFlashLinkQualityChart(){
      try{
        const saved = localStorage.getItem(FLASH_LINK_CHART_STORAGE_KEY);
        if(saved === "rssi" || saved === "loss" || saved === "hz"){
          flashLinkChartMetric = saved;
        }
      }catch(_e){}
      updateFlashLinkChartTabs();
      (el.flashLinkChartTabs || []).forEach((tab)=>{
        tab.addEventListener("click",()=>{
          setFlashLinkChartMetric(tab.dataset.flChartMetric, true);
        });
      });
      (el.dashboardSectionTabs || []).forEach((tab)=>{
        tab.addEventListener("click",()=>{
          setDashboardSectionView(tab.dataset.dashboardSection);
        });
      });
      (el.dashboardStageLinkMetricButtons || []).forEach((tab)=>{
        tab.addEventListener("click",()=>{
          setDashboardStageLinkChartMetric(
            Number(tab.dataset.stageId),
            tab.dataset.dashboardStageLinkMetric
          );
        });
      });
      updateDashboardStageLinkChartTabs(1);
      updateDashboardStageLinkChartTabs(2);
      updateDashboardSectionTabs();
      if(window.ResizeObserver &&
         (el.flashLinkQualityChart ||
          el.dashboardStage1LinkQualityChart ||
          el.dashboardStage2LinkQualityChart) &&
         !flashLinkChartResizeObserver){
        flashLinkChartResizeObserver = new ResizeObserver(()=>scheduleFlashLinkChartRender());
        if(el.flashLinkQualityChart) flashLinkChartResizeObserver.observe(el.flashLinkQualityChart);
        if(el.dashboardStage1LinkQualityChart){
          flashLinkChartResizeObserver.observe(el.dashboardStage1LinkQualityChart);
        }
        if(el.dashboardStage2LinkQualityChart){
          flashLinkChartResizeObserver.observe(el.dashboardStage2LinkQualityChart);
        }
      }
      scheduleFlashLinkChartRender();
    }
    // A started capture keeps its plan when the mission changes.
    function flashLinkReportPlan(){
      if(flashLinkReportState.phase !== "idle") return flashLinkReportState.plan;
      return isSingleStageMission() ? LINK_TEST : FLASH_LINK_CHECK;
    }
    function getFlashLinkReportPlacementSteps(step){
      const currentStep = Number(step) === 2 ? 2 : 1;
      if(flashLinkReportPlan().runs > 1){
        const ko = currentLang === "ko";
        return currentStep === 1
          ? [ko ? "지상국은 PC/폰 옆에, 로켓 보드는 시험할 거리에 두세요. PDR의 시험 거리는 5km입니다."
              : "Place Ground beside the PC/phone and the rocket board at the test distance. The PDR tests at 5 km."]
          : (ko ? [
              "지상국 안테나를 로켓 쪽으로 향하게 하고, 금속·배터리·손·노트북에서 30cm 이상 띄우세요.",
              "10분씩 3회 측정합니다. 끝날 때까지 두 보드를 움직이거나 화면을 끄지 마세요."
            ] : [
              "Point the ground antenna at the rocket and keep it 30 cm from metal, batteries, hands, and laptops.",
              "Three runs of 10 minutes follow. Do not move the boards or turn off the screen until they end."
            ]);
      }
      if(currentLang === "en"){
        return currentStep === 1
          ? ["Place Ground beside the PC/phone and Avionics 2-5 m ahead at the same height."]
          : [
              "Align both antennas in the same direction and face them toward each other.",
              "Keep them 30 cm from metal, batteries, hands, and laptops, then do not move them."
            ];
      }
      return currentStep === 1
        ? ["지상국은 PC/폰 옆, 에비오닉스는 2~5m 앞 같은 높이에 두세요."]
        : [
            "두 안테나를 같은 방향으로 세우고 서로 마주 보게 하세요.",
            "금속·배터리·손·노트북에서 30cm 이상 띄운 뒤 움직이지 마세요."
          ];
    }
    function renderFlashLinkReportSteps(){
      if(!el.flashLinkReportSteps) return;
      el.flashLinkReportSteps.innerHTML = getFlashLinkReportPlacementSteps(flashLinkReportState.introStep)
        .map((text)=>'<div class="flash-link-report-step">' + escapeHtmlText(text) + '</div>')
        .join("");
    }
    // "1/3" while the runs of the link test are counted down and measured, otherwise empty.
    function flashLinkReportRunLabel(){
      const {phase, plan, runs} = flashLinkReportState;
      if(!plan || plan.runs < 2 || (phase !== "countdown" && phase !== "running")) return "";
      return (runs.length + (phase === "countdown" ? 1 : 0)) + "/" + plan.runs;
    }
    function flashLinkReportRemain(){
      const seconds = Math.max(0, Math.ceil((flashLinkReportState.endsAtMs - Date.now()) / 1000));
      if(!flashLinkReportRunLabel()) return seconds + "s";
      return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
    }
    function flashLinkReportPhaseLabel(){
      const phase = flashLinkReportState.phase;
      const run = flashLinkReportRunLabel();
      const prefix = run ? run + " " : "";
      if(phase === "countdown"){
        const remain = Math.max(1, Math.ceil((flashLinkReportState.countdownEndsAtMs - Date.now()) / 1000));
        return prefix + "START " + remain + "s";
      }
      if(phase === "running") return prefix + "REC " + flashLinkReportRemain();
      if(phase === "exporting") return "XLSX";
      return flashLinkReportState.lastExportName ? "DONE" : "READY";
    }
    function updateFlashLinkReportUi(){
      const phase = flashLinkReportState.phase;
      const run = flashLinkReportRunLabel();
      if(el.flashLinkReportHint){
        const hintKey = flashLinkReportPlan().runs > 1 ? "settingsFlashLinkTestHint" : "settingsFlashLinkReportHint";
        if(el.flashLinkReportHint.getAttribute("data-i18n") !== hintKey){
          el.flashLinkReportHint.setAttribute("data-i18n", hintKey);
          el.flashLinkReportHint.textContent = t(hintKey);
        }
      }
      if(el.flashLinkReportStatus){
        el.flashLinkReportStatus.textContent = flashLinkReportPhaseLabel();
      }
      if(el.flashLinkReportBtn){
        if(phase === "countdown"){
          const remain = Math.max(1, Math.ceil((flashLinkReportState.countdownEndsAtMs - Date.now()) / 1000));
          el.flashLinkReportBtn.textContent = String(remain) + "...";
        }else if(phase === "running"){
          const span = Math.max(1, flashLinkReportState.endsAtMs - flashLinkReportState.startedAtMs);
          const done = Math.max(0, Math.min(1, (Date.now() - flashLinkReportState.startedAtMs) / span));
          el.flashLinkReportBtn.textContent = (currentLang === "ko"
            ? (run ? run + "회 측정 중 " : "수집 중 ")
            : (run ? "Run " + run + " " : "Recording ")) + Math.round(done * 100) + "%";
        }else if(phase === "exporting"){
          el.flashLinkReportBtn.textContent = currentLang === "ko" ? "XLSX 생성중" : "Building XLSX";
        }else{
          el.flashLinkReportBtn.textContent = t("flashLinkReportBtn");
        }
        el.flashLinkReportBtn.disabled = phase === "exporting";
      }
      if(!el.flashLinkReportOverlay || el.flashLinkReportOverlay.classList.contains("hidden")) return;
      const running = phase === "running";
      const countdown = phase === "countdown";
      const exporting = phase === "exporting";
      const introStep = flashLinkReportState.introStep === 2 ? 2 : 1;
      if(el.flashLinkReportTitle){
        el.flashLinkReportTitle.textContent = exporting
          ? (currentLang === "ko" ? "보고서 생성 중" : "Building report")
          : (running
              ? (currentLang === "ko" ? "통신 품질 기록 중" : "Recording link quality")
              : (countdown
                  ? (currentLang === "ko" ? "측정 준비" : "Get ready")
                  : (currentLang === "ko" ? "통신 보고서 내보내기" : "Export communication report")));
      }
      if(el.flashLinkReportText){
        if(exporting){
          el.flashLinkReportText.textContent = currentLang === "ko"
            ? "수집 데이터를 정리하고 보고서를 생성하는 중입니다."
            : "Summarizing collected data and generating Excel charts.";
        }else if(running){
          const remain = Math.max(0, Math.ceil((flashLinkReportState.endsAtMs - Date.now()) / 1000));
          el.flashLinkReportText.textContent = run
            ? (currentLang === "ko"
              ? run + "회차 측정 중입니다. 두 보드를 움직이거나 화면을 끄지 마세요. 이 창은 닫아도 측정이 계속됩니다."
              : "Run " + run + " is being measured. Do not move the boards or turn off the screen. Closing this window does not stop it.")
            : currentLang === "ko"
            ? ("남은 시간 " + remain + "초. 두 보드를 움직이지 말고 사이를 가리지 마세요.")
            : (remain + " seconds remaining. Do not move or block the boards.");
        }else if(countdown){
          el.flashLinkReportText.textContent = run
            ? (currentLang === "ko"
              ? "3초 후 " + run + "회차 10분 측정을 시작합니다. 지금부터 두 기기를 고정해 주세요."
              : "Run " + run + " of 10 minutes starts after 3 seconds. Keep both devices still now.")
            : currentLang === "ko"
            ? "3초 후 60초 측정을 시작합니다. 지금부터 두 기기를 고정해 주세요."
            : "The 60-second capture starts after 3 seconds. Keep both devices still now.";
        }else{
          el.flashLinkReportText.textContent = currentLang === "ko"
            ? (introStep === 1 ? "기기 배치" : "안테나 및 주변 확인")
            : (introStep === 1 ? "Device placement" : "Antenna and surroundings");
        }
      }
      if(el.flashLinkReportStep){
        el.flashLinkReportStep.style.display = (phase === "idle") ? "" : "none";
        const stepOneLabel = currentLang === "ko" ? "배치" : "Placement";
        const stepTwoLabel = currentLang === "ko" ? "환경" : "Environment";
        el.flashLinkReportStep.setAttribute("aria-label", "STEP " + introStep + " / 2");
        el.flashLinkReportStep.innerHTML =
          '<span class="' + (introStep === 1 ? "is-active" : "is-complete") + '">' +
            '<b>01</b><em>' + stepOneLabel + '</em>' +
          '</span>' +
          '<i aria-hidden="true"></i>' +
          '<span class="' + (introStep === 2 ? "is-active" : "") + '">' +
            '<b>02</b><em>' + stepTwoLabel + '</em>' +
          '</span>';
      }
      if(el.flashLinkReportVisual){
        el.flashLinkReportVisual.style.display = (phase === "idle") ? "" : "none";
        el.flashLinkReportVisual.dataset.step = String(introStep);
      }
      if(el.flashLinkReportSteps){
        el.flashLinkReportSteps.style.display = (!running && !countdown && !exporting) ? "" : "none";
        if(phase === "idle") renderFlashLinkReportSteps();
      }
      if(el.flashLinkReportProgress){
        el.flashLinkReportProgress.classList.toggle("hidden", !(running || countdown || exporting));
        if(exporting){
          el.flashLinkReportProgress.textContent = "XLSX";
        }else if(countdown){
          const remain = Math.max(1, Math.ceil((flashLinkReportState.countdownEndsAtMs - Date.now()) / 1000));
          el.flashLinkReportProgress.textContent = String(remain);
        }else if(running){
          el.flashLinkReportProgress.textContent = flashLinkReportRemain();
        }
      }
      if(el.flashLinkReportStart){
        el.flashLinkReportStart.style.display = (phase === "idle") ? "" : "none";
        el.flashLinkReportStart.textContent = currentLang === "ko"
          ? (introStep === 1 ? "다음" : "측정 시작")
          : (introStep === 1 ? "Next" : "Start capture");
      }
      if(el.flashLinkReportCancel){
        el.flashLinkReportCancel.textContent = (phase === "countdown" || phase === "running")
          ? (currentLang === "ko" ? "측정 취소" : "Cancel capture")
          : (currentLang === "ko" ? "닫기" : "Close");
        el.flashLinkReportCancel.style.display = (phase === "countdown" || phase === "running") ? "" : "none";
      }
    }
    function clearFlashLinkReportTimer(){
      if(flashLinkReportState.timer){
        clearInterval(flashLinkReportState.timer);
        flashLinkReportState.timer = null;
      }
    }
    function showFlashLinkReportOverlay(){
      if(flashLinkReportState.phase === "idle"){
        flashLinkReportState.introStep = 1;
      }
      renderFlashLinkReportSteps();
      if(el.settingsOverlay && !el.settingsOverlay.classList.contains("hidden")){
        hideSettings();
      }
      setOverlayVisible(el.flashLinkReportOverlay, true);
      updateFlashLinkReportUi();
    }
    function hideFlashLinkReportOverlay(){
      setOverlayVisible(el.flashLinkReportOverlay, false);
    }
    function resetFlashLinkReport(){
      clearFlashLinkReportTimer();
      flashLinkReportState.phase = "idle";
      flashLinkReportState.plan = null;
      flashLinkReportState.runs = [];
      flashLinkReportState.startedAtMs = 0;
      flashLinkReportState.endsAtMs = 0;
      flashLinkReportState.countdownEndsAtMs = 0;
      flashLinkReportState.lastSampleMs = 0;
      flashLinkReportState.samples = [];
      updateFlashLinkReportUi();
      hideFlashLinkReportOverlay();
    }
    function abortFlashLinkReport(){
      // Finished runs of the link test are saved: each of them took ten minutes.
      const finished = flashLinkReportState.runs.filter((run)=>run.complete);
      if(finished.length){
        flashLinkReportState.runs = finished;
        flashLinkReportState.samples = flashLinkReportState.samples.filter((sample)=>finished.some((run)=>run.number === sample.run));
        saveFlashLinkReport();
        return;
      }
      resetFlashLinkReport();
      showToast(currentLang === "ko" ? "통신 측정을 취소했습니다" : "Communication report capture canceled.", "notice", {key:"flash-link-report"});
    }
    function startFlashLinkReport(){
      flashLinkReportState.plan = flashLinkReportPlan();
      flashLinkReportState.runs = [];
      flashLinkReportState.samples = [];
      startFlashLinkReportCountdown();
      showFlashLinkReportOverlay();
    }
    function startFlashLinkReportCountdown(){
      clearFlashLinkReportTimer();
      flashLinkReportState.phase = "countdown";
      flashLinkReportState.lastSampleMs = 0;
      flashLinkReportState.countdownEndsAtMs = Date.now() + (FLASH_LINK_REPORT_COUNTDOWN_SEC * 1000);
      flashLinkReportState.timer = setInterval(()=>{
        if(Date.now() >= flashLinkReportState.countdownEndsAtMs){
          beginFlashLinkReportCapture();
          return;
        }
        updateFlashLinkReportUi();
      }, 120);
      updateFlashLinkReportUi();
    }
    function handleFlashLinkReportControl(controlId){
      if(controlId === "flashLinkReportBtn"){
        showFlashLinkReportOverlay();
        return true;
      }
      if(controlId === "flashLinkReportStart"){
        if(flashLinkReportState.phase === "idle" && flashLinkReportState.introStep === 1){
          flashLinkReportState.introStep = 2;
          updateFlashLinkReportUi();
          return true;
        }
        startFlashLinkReport();
        return true;
      }
      if(controlId === "flashLinkReportCancel" || controlId === "flashLinkReportClose"){
        if(controlId === "flashLinkReportClose" && flashLinkReportRunLabel()){
          hideFlashLinkReportOverlay();
          showToast(currentLang === "ko" ? "통신 시험은 계속됩니다\n설정의 통신 보고서에서 진행 상황을 보거나 취소할 수 있습니다." : "The link test continues\nSee its progress or cancel it in the settings, Communication report.", "info", {key:"flash-link-report"});
        }else if(flashLinkReportState.phase === "countdown" || flashLinkReportState.phase === "running"){
          abortFlashLinkReport();
        }else{
          hideFlashLinkReportOverlay();
        }
        return true;
      }
      return false;
    }
    function beginFlashLinkReportCapture(){
      clearFlashLinkReportTimer();
      const now = Date.now();
      const {plan, runs} = flashLinkReportState;
      if(plan.runs > 1) runs.push(createLinkTestRun(runs.length + 1, now));
      flashLinkReportState.phase = "running";
      flashLinkReportState.startedAtMs = now;
      flashLinkReportState.endsAtMs = now + plan.runMs;
      flashLinkReportState.lastSampleMs = 0;
      flashLinkReportState.timer = setInterval(()=>{
        if(Date.now() >= flashLinkReportState.endsAtMs){
          finishFlashLinkReportCapture();
          return;
        }
        updateFlashLinkReportUi();
      }, 180);
      const run = flashLinkReportRunLabel();
      addLogLine("ALTIS INTELLIGENT LINK1 communication report capture started." + (run ? " Run " + run : ""), "INFO");
      if(run && runs.length === 1){
        showToast(currentLang === "ko" ? "통신 시험 1회차를 시작합니다\n10분 동안 두 보드를 움직이지 마세요." : "Link test run 1 started\nKeep both boards still for 10 minutes.", "info", {key:"flash-link-report"});
      }else if(!run){
        showToast(currentLang === "ko" ? "60초 동안 통신 상태를 측정합니다\n두 기기를 움직이지 마세요." : "Measuring the link for 60 seconds\nKeep both devices still.", "info", {key:"flash-link-report"});
      }
      updateFlashLinkReportUi();
    }
    function finishFlashLinkReportCapture(){
      if(flashLinkReportState.phase !== "running") return;
      const {plan, runs} = flashLinkReportState;
      const run = runs[runs.length - 1];
      if(run){
        finishLinkTestRun(run, flashLinkReportState.endsAtMs);
        const outcome = describeLinkTestRun(run);
        addLogLine("Link test run " + run.number + "/" + plan.runs + " :: " + outcome, "INFO");
        if(runs.length < plan.runs){
          showToast((currentLang === "ko" ? "통신 시험 " + run.number + "회차를 마쳤습니다\n" : "Link test run " + run.number + " finished\n") + outcome, "info", {key:"flash-link-report", duration:8000});
          startFlashLinkReportCountdown();
          return;
        }
      }
      saveFlashLinkReport();
    }
    function saveFlashLinkReport(){
      clearFlashLinkReportTimer();
      flashLinkReportState.phase = "exporting";
      updateFlashLinkReportUi();
      setTimeout(()=>{
        try{
          exportFlashLinkCommunicationReport(flashLinkReportState.samples.slice(), flashLinkReportState.runs);
        }catch(err){
          reportSilentException("flash-link-report-export", err);
          showToast(currentLang === "ko" ? "통신 보고서를 만들지 못했습니다\n다시 측정하세요." : "Could not create the link report\nMeasure again.", "error", {key:"flash-link-report"});
        }finally{
          resetFlashLinkReport();
        }
      }, 80);
    }
    function recordFlashLinkReportSample(sample, src){
      if(flashLinkReportState.phase === "idle") return;
      const now = Date.now();
      // The timers of a background tab come late; the data still starts and ends a run in time.
      if(flashLinkReportState.phase === "countdown" && now >= flashLinkReportState.countdownEndsAtMs) beginFlashLinkReportCapture();
      else if(flashLinkReportState.phase === "running" && now >= flashLinkReportState.endsAtMs) finishFlashLinkReportCapture();
      if(flashLinkReportState.phase !== "running") return;
      const run = flashLinkReportState.runs[flashLinkReportState.runs.length - 1];
      if(run){
        recordLinkTestFrame(run, {
          ground:sample.role === "ground",
          counters:readLinkTestCounters(src),
          peerAgeMs:Number(src.fl_peer_age_ms ?? NaN),
          rssiDbm:sample.rssiDbm
        }, now);
      }
      if(flashLinkReportState.lastSampleMs > 0 &&
         (now - flashLinkReportState.lastSampleMs) < flashLinkReportState.plan.sampleMs){
        return;
      }
      flashLinkReportState.lastSampleMs = now;
      flashLinkReportState.samples.push(Object.assign({time:now}, run ? {run:run.number} : {}, sample));
    }
    function flashLinkReportNumbers(samples, key){
      const out = [];
      (Array.isArray(samples) ? samples : []).forEach((sample)=>{
        const value = Number(sample && sample[key]);
        if(isFinite(value)) out.push(value);
      });
      return out;
    }
    function calcNumberStats(values){
      const list = (Array.isArray(values) ? values : []).filter((value)=>isFinite(Number(value))).map(Number);
      if(!list.length){
        return {count:0, min:null, max:null, avg:null, std:null, p05:null, p95:null};
      }
      const sorted = list.slice().sort((a,b)=>a-b);
      const sum = list.reduce((acc, value)=>acc + value, 0);
      const avg = sum / list.length;
      const variance = list.reduce((acc, value)=>acc + Math.pow(value - avg, 2), 0) / list.length;
      const percentile = (p)=>{
        if(sorted.length === 1) return sorted[0];
        const pos = (sorted.length - 1) * p;
        const low = Math.floor(pos);
        const high = Math.ceil(pos);
        const frac = pos - low;
        return sorted[low] + ((sorted[high] - sorted[low]) * frac);
      };
      return {
        count:list.length,
        min:sorted[0],
        max:sorted[sorted.length - 1],
        avg,
        std:Math.sqrt(variance),
        p05:percentile(0.05),
        p95:percentile(0.95)
      };
    }
    function calcFlashLinkReportStats(samples, plan){
      const list = Array.isArray(samples) ? samples : [];
      const modeSample = list.find((sample)=>sample && sample.stage2Mode != null);
      const targetHz = plan.targetHz ? plan.targetHz : modeSample
        ? (modeSample.stage2Mode ? 50 : 100)
        : targetStreamHz();
      const sampleCount = list.length;
      const hzStats = calcNumberStats(flashLinkReportNumbers(list, "rxHz"));
      const lossStats = calcNumberStats(flashLinkReportNumbers(list, "lossPct"));
      const rssiStats = calcNumberStats(flashLinkReportNumbers(list, "rssiDbm"));
      let operationalCount = 0;
      let remoteValidCount = 0;
      let stableHzCount = 0;
      let offlineMs = 0;
      let dropoutCount = 0;
      let wasOffline = false;
      for(let i = 0; i < list.length; i++){
        const sample = list[i] || {};
        const operational = !!sample.operational;
        if(operational) operationalCount += 1;
        if(sample.remoteValid) remoteValidCount += 1;
        if(isFinite(Number(sample.rxHz)) && Number(sample.rxHz) >= targetHz * 0.9) stableHzCount += 1;
        const dt = Math.max(0, Math.min(1000,
          i + 1 < list.length ? (Number(list[i + 1].time) - Number(sample.time)) : plan.sampleMs
        ));
        if(!operational) offlineMs += dt;
        if(!operational && !wasOffline) dropoutCount += 1;
        wasOffline = !operational;
      }
      const availabilityPct = sampleCount ? (operationalCount / sampleCount) * 100 : 0;
      const remoteValidPct = sampleCount ? (remoteValidCount / sampleCount) * 100 : 0;
      const stableHzPct = sampleCount ? (stableHzCount / sampleCount) * 100 : 0;
      const avgHz = hzStats.avg == null ? 0 : hzStats.avg;
      const avgLoss = lossStats.avg == null ? 100 : lossStats.avg;
      const avgRssi = rssiStats.avg == null ? -127 : rssiStats.avg;
      let grade = "FAIL";
      let verdict = currentLang === "ko" ? "링크 품질 확인 필요" : "Link quality needs review";
      if(sampleCount > 0 && availabilityPct >= 99 && avgHz >= targetHz * 0.9 && avgLoss <= 5 && avgRssi >= -70){
        grade = "EXCELLENT";
        verdict = currentLang === "ko" ? "대회 보고서에 쓰기 좋은 매우 안정적인 링크" : "Very stable link, suitable for report evidence";
      }else if(sampleCount > 0 && availabilityPct >= 95 && avgHz >= targetHz * 0.8 && avgLoss <= 10 && avgRssi >= -80){
        grade = "GOOD";
        verdict = currentLang === "ko" ? "운용 가능한 안정 링크" : "Operationally stable link";
      }else if(sampleCount > 0 && availabilityPct >= 85 && avgHz >= targetHz * 0.6){
        grade = "CHECK";
        verdict = currentLang === "ko" ? "안테나 배치/차폐/거리 재확인 권장" : "Recheck antenna placement, blockage, and distance";
      }
      return {
        sampleCount,
        durationSec: sampleCount >= 2
          ? Math.max(0, (Number(list[list.length - 1].time) - Number(list[0].time)) / 1000)
          : 0,
        availabilityPct,
        remoteValidPct,
        targetHz,
        stableHzPct,
        offlineSec: offlineMs / 1000,
        dropoutCount,
        hz:hzStats,
        loss:lossStats,
        rssi:rssiStats,
        grade,
        verdict
      };
    }
    function reportRound(value, digits){
      if(value == null || !isFinite(Number(value))) return "";
      return Number(Number(value).toFixed(digits == null ? 2 : digits));
    }
    function reportText(value, digits, suffix){
      if(value == null || !isFinite(Number(value))) return "-";
      return Number(value).toFixed(digits == null ? 2 : digits) + (suffix || "");
    }
    function exportFlashLinkCommunicationReport(samples, runs){
      const list = Array.isArray(samples) ? samples : [];
      const plan = flashLinkReportPlan();
      const linkTest = plan.runs > 1;
      const stats = calcFlashLinkReportStats(list, plan);
      if(linkTest) Object.assign(stats, evaluateLinkTest(runs));
      const now = new Date();
      const pad = (n)=>String(n).padStart(2, "0");
      const stamp = now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + "_" +
        pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds());
      const filename = "ALTIS_INTELLIGENT_LINK1_REPORT_" + stamp + ".xlsx";
      const roleLabel = normalizeFlashLinkRole(flashLinkUiRole) === "ground" ? "GROUND" : "AVIONICS";
      const peer = list.length ? String(list[list.length - 1].peer || "--") : "--";
      const infoRows = [
        {cells:["ALTIS INTELLIGENT LINK1 COMMUNICATION REPORT"], style:2},
        {cells:["Generated at", now.toISOString()], style:3},
        {cells:["Protocol", "ALTIS Intelligent-b10 / ALTIS INTELLIGENT LINK1 ESP-NOW LR"], style:3},
        {cells:["Board role", roleLabel], style:3},
        {cells:["Peer", peer || "--"], style:3},
        {cells:["Target rate", stats.targetHz + " Hz"], style:3},
        {cells:["Capture duration target", (linkTest ? plan.runs + " x " : "") + (plan.runMs / 1000) + " s"], style:3},
        {cells:["Captured samples", stats.sampleCount], style:3},
        {cells:["Verdict", stats.grade + " - " + stats.verdict], style:3},
        {cells:["Note", "RSSI is dBm. dBi is antenna gain, not received signal strength."], style:3}
      ];
      const summaryRows = [
        {cells:["SUMMARY"], style:2},
        ["Metric", "Value", "Unit", "Note"],
        ["Overall grade", stats.grade, "", stats.verdict],
        ["Capture span", reportRound(stats.durationSec, 2), "s", "First to last captured report sample"],
        ["Link availability", reportRound(stats.availabilityPct, 2), "%", "LINKED and remote data valid"],
        ["Remote/avionics data valid", reportRound(stats.remoteValidPct, 2), "%", "Ground station receiving avionics telemetry"],
        ["Stable rate ratio", reportRound(stats.stableHzPct, 2), "%", "Samples with receive Hz >= " + (stats.targetHz * 0.9).toFixed(0)],
        ["Dropout events", stats.dropoutCount, "count", "Contiguous offline periods in the capture"],
        ["Estimated offline time", reportRound(stats.offlineSec, 2), "s", "Estimated from report sample intervals"],
        ["Average receive rate", reportRound(stats.hz.avg, 2), "Hz", "ALTIS INTELLIGENT LINK1 receive Hz"],
        ["Minimum receive rate", reportRound(stats.hz.min, 2), "Hz", "Worst observed rate"],
        ["Average packet loss", reportRound(stats.loss.avg, 2), "%", "Protocol loss estimate"],
        ["Maximum packet loss", reportRound(stats.loss.max, 2), "%", "Worst observed packet loss"],
        ["Average RSSI", reportRound(stats.rssi.avg, 2), "dBm", "Closer to 0 is stronger"],
        ["Minimum RSSI", reportRound(stats.rssi.min, 2), "dBm", "Weakest observed signal"],
        ["RSSI standard deviation", reportRound(stats.rssi.std, 2), "dB", "Lower is steadier"],
        ["RSSI p05 / p95", reportText(stats.rssi.p05, 1, " dBm") + " / " + reportText(stats.rssi.p95, 1, " dBm"), "", "5th and 95th percentile"]
      ];
      const procedureRows = [
        {cells:["TEST PLACEMENT GUIDE"], style:2},
        ["Step", "Instruction"],
        ...getFlashLinkReportPlacementSteps(1).concat(getFlashLinkReportPlacementSteps(2)).map((text, index)=>[index + 1, text]),
        [4, "Recommended baseline: first test at 2-5 m line of sight, then repeat at increasing range with the same antenna orientation."],
        [5, "Do not run long high-power tests with antennas disconnected."]
      ];
      const eventRows = [["Time ISO", "Tag", "Message"]];
      for(const e of eventLog.slice(-250)){
        eventRows.push([e.time || "", e.tag || "", e.message || ""]);
      }
      const sampleRows = [[
        "time_s", "time_iso", "status", "role", "origin", "peer",
        "rx_hz", "packet_loss_pct", "rssi_dbm", "rssi_age_ms",
        "linked", "remote_valid", "app_rx_hz", "transport_online", ...(linkTest ? ["run"] : [])
      ]];
      const baseMs = list.length ? Number(list[0].time) : Date.now();
      for(const sample of list){
        const timeMs = Number(sample.time);
        sampleRows.push([
          reportRound((timeMs - baseMs) / 1000, 3),
          new Date(isFinite(timeMs) ? timeMs : Date.now()).toISOString(),
          sample.operational ? "LINKED" : "OFFLINE",
          String(sample.role || ""),
          dataOriginLabel(sample.origin || "local"),
          String(sample.peer || "--"),
          reportRound(sample.rxHz, 2),
          reportRound(sample.lossPct, 2),
          reportRound(sample.rssiDbm, 1),
          reportRound(sample.rssiAgeMs, 0),
          sample.linked ? 1 : 0,
          sample.remoteValid ? 1 : 0,
          reportRound(sample.appRxHz, 2),
          sample.transportOnline ? 1 : 0,
          ...(linkTest ? [sample.run] : [])
        ]);
      }
      const chartRows = sampleRows.length;
      const hzMax = Math.max(linkTest ? 20 : 60, Math.ceil(((stats.hz.max == null ? 0 : stats.hz.max) + 5) / 10) * 10);
      const lossMax = Math.max(5, Math.ceil(((stats.loss.max == null ? 0 : stats.loss.max) + 1) / 5) * 5);
      const xTickSkip = list.length > 12 ? Math.max(1, Math.round(list.length / 12)) : 1;
      const chartConfig = chartRows >= 3 ? {
        sheetName:"SAMPLES",
        startRow:2,
        endRow:chartRows,
        axisTitleX:"time (s)",
        hideXGridlines:true,
        xNumFmt:"0",
        xTickSkip,
        xLabelCol:"A",
        chart1:{
          title:"RSSI (dBm)",
          axisYTitle:"dBm",
          majorUnit:linkTest ? 20 : 10,
          yMin:linkTest ? -130 : -110,
          yMax:linkTest ? -10 : -20,
          series:[{col:"I", nameCell:"SAMPLES!$I$1", color:"22C55E"}]
        },
        chart2:{
          title:"Packet Loss (%)",
          axisYTitle:"%",
          majorUnit:Math.max(1, Math.ceil(lossMax / 5)),
          yMin:0,
          yMax:lossMax,
          series:[{col:"H", nameCell:"SAMPLES!$H$1", color:"EF4444"}]
        },
        chart3:{
          title:"Receive Hz",
          axisYTitle:"Hz",
          majorUnit:10,
          yMin:0,
          yMax:hzMax,
          series:[{col:"G", nameCell:"SAMPLES!$G$1", color:"3B82F6"}]
        }
      } : null;
      const xlsxBytes = buildXlsxBytes([
        {name:"INFO", rows:infoRows},
        {name:"SUMMARY", rows:summaryRows},
        ...(linkTest ? [{name:"PDR TEST", rows:buildLinkTestRows(runs)}] : []),
        {name:"SAMPLES", rows:sampleRows},
        {name:"PROCEDURE", rows:procedureRows},
        {name:"EVENT", rows:eventRows}
      ], chartConfig);
      downloadBlobAsFile(
        new Blob([xlsxBytes], {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),
        filename
      );
      flashLinkReportState.lastExportName = filename;
      addLogLine("ALTIS INTELLIGENT LINK1 communication report XLSX export: " + filename, "INFO");
      showToast((currentLang === "ko" ? "통신 보고서를 엑셀 파일로 저장했습니다" : "Communication report exported as XLSX.") + (linkTest ? "\n" + stats.verdict : ""), "success", {key:"flash-link-report"});
    }
    function setDashboardCommunicationNodeState(name, state, statusText, current){
      if(!el.dashboardCommunicationCard) return;
      const node = el.dashboardCommunicationCard.querySelector('[data-dashboard-node="' + name + '"]');
      const status = el.dashboardCommunicationCard.querySelector('[data-dashboard-node-status="' + name + '"]');
      if(node){
        node.classList.remove("is-online", "is-offline", "is-standby", "is-disabled", "is-current");
        node.classList.add("is-" + state);
        node.classList.toggle("is-current", !!current);
      }
      if(status) status.textContent = statusText;
    }
    function setDashboardCommunicationLinkState(name, state){
      if(!el.dashboardCommunicationCard) return;
      el.dashboardCommunicationCard.querySelectorAll(
        '[data-dashboard-link="' + name + '"],[data-dashboard-link-label="' + name + '"]'
      ).forEach((link)=>{
        link.classList.remove("is-online", "is-offline", "is-standby");
        link.classList.add("is-" + state);
        if(link.dataset.dashboardLinkLabel){
          if(state === "online" && link.dataset.labelOnline){
            link.textContent = link.dataset.labelOnline;
          }else if(state === "standby" && link.dataset.labelStandby){
            link.textContent = link.dataset.labelStandby;
          }
        }
      });
    }
    function getDashboardStageLinkSnapshot(stageId){
      const id = Number(stageId) === 2 ? 2 : 1;
      const state = stageTelemetryStore[id];
      const data = state && state.data ? state.data : {};
      let rxHz = readFirstFiniteLinkMetric(
        data.stage_rx_hz, data.fl_rx_hz, data.flash_link_rx_hz
      );
      let lossPermille = readFirstFiniteLinkMetric(
        data.stage_loss_permille, data.fl_loss_permille, data.flash_link_loss_permille
      );
      let rssiDbm = readFirstFiniteLinkMetric(
        data.stage_rssi_dbm, data.fl_rssi_dbm, data.flash_link_rssi_dbm
      );
      let rssiAgeMs = readFirstFiniteLinkMetric(
        data.stage_rssi_age_ms, data.fl_rssi_age_ms, data.flash_link_rssi_age_ms
      );
      if(flashLinkUiTargetNodeId === id){
        if(!isFinite(rxHz)) rxHz = flashLinkUiRxHz;
        if(!isFinite(lossPermille)) lossPermille = flashLinkUiLossPermille;
        if(!isFinite(rssiDbm) || rssiDbm <= -126){
          rssiDbm = flashLinkUiRssiDbm;
          rssiAgeMs = flashLinkUiRssiValid ? 0 : 4294967295;
        }
      }
      // Stage 2 normally reaches the ground through stage 1. Older ground
      // builds can expose the relayed stage-2 RX rate before they populate the
      // stage-2 RSSI tail fields. In that route the ground-facing physical hop
      // is the same stage-1 link, so use its fresh RSSI rather than leaving the
      // entire stage-2 chart blank. Direct stage-2 operation never uses this
      // fallback.
      if(id === 2 && flashLinkStage2Route === "relay" &&
         (!isFinite(rssiDbm) || rssiDbm <= -126 ||
          (isFinite(rssiAgeMs) && rssiAgeMs > 6000))){
        const relayRoute = getDashboardStageLinkSnapshot(1);
        if(relayRoute.rssiValid){
          rssiDbm = relayRoute.rssiDbm;
          rssiAgeMs = 0;
        }
      }
      if(id === 1 && flashLinkStage1Route === "relay" &&
         flashLinkStage2Route !== "relay" &&
         (!isFinite(rssiDbm) || rssiDbm <= -126 ||
          (isFinite(rssiAgeMs) && rssiAgeMs > 6000))){
        const relayRoute = getDashboardStageLinkSnapshot(2);
        if(relayRoute.rssiValid){
          rssiDbm = relayRoute.rssiDbm;
          rssiAgeMs = 0;
        }
      }
      const available = !!(
        (state && state.valid) ||
        (flashLinkUiTargetNodeId === id && flashLinkUiHasStatus)
      );
      return {
        available,
        rxHz:isFinite(rxHz) ? Math.max(0, rxHz) : NaN,
        lossPermille:isFinite(lossPermille) ? Math.max(0, lossPermille) : NaN,
        rssiDbm,
        rssiValid:available && isFinite(rssiDbm) && rssiDbm > -126 &&
          (!isFinite(rssiAgeMs) || rssiAgeMs <= 6000)
      };
    }
    function syncDashboardStageLinkMetrics(stageId, enabled){
      const id = Number(stageId) === 2 ? 2 : 1;
      const snapshot = enabled
        ? getDashboardStageLinkSnapshot(id)
        : {available:false, rxHz:NaN, lossPermille:NaN, rssiDbm:NaN, rssiValid:false};
      if(enabled && snapshot.available){
        recordDashboardStageLinkChartSample(id, {
          stage_rssi_dbm:snapshot.rssiValid ? snapshot.rssiDbm : null,
          stage_rssi_age_ms:snapshot.rssiValid ? 0 : null,
          stage_loss_permille:snapshot.lossPermille,
          stage_rx_hz:snapshot.rxHz
        });
      }
      const rssiEl = id === 1
        ? el.dashboardStage1CommunicationRssi
        : el.dashboardStage2CommunicationRssi;
      const lossEl = id === 1
        ? el.dashboardStage1CommunicationLoss
        : el.dashboardStage2CommunicationLoss;
      const rateEl = id === 1
        ? el.dashboardStage1CommunicationRate
        : el.dashboardStage2CommunicationRate;
      if(rssiEl){
        rssiEl.textContent = snapshot.rssiValid
          ? String(Math.round(snapshot.rssiDbm))
          : "--";
      }
      if(lossEl){
        lossEl.textContent = snapshot.available && isFinite(snapshot.lossPermille)
          ? (snapshot.lossPermille / 10).toFixed(1)
          : "--";
      }
      if(rateEl){
        rateEl.textContent = snapshot.available && isFinite(snapshot.rxHz)
          ? String(Math.round(snapshot.rxHz))
          : "--";
      }
    }
    function syncDashboardCommunicationUi(){
      if(!el.dashboardCommunicationCard) return;
      syncMissionStageLabels();
      const flashLinkEnabled = getSettingsOperationModeValue() === "flash_link";
      const transportOnline = !!(connOk || wsConnected || serialConnected);
      const mobileClient = !!(
        isMobileLayout() ||
        (window.matchMedia && window.matchMedia("(max-width: 700px) and (pointer: coarse)").matches)
      );
      const roleNode1 = flashLinkUiRole === "avionics" && flashLinkUiNodeId === 1;
      const roleNode2 = flashLinkUiRole === "avionics" && flashLinkUiNodeId === 2;
      const stage2ModeEnabled = flashLinkUiHasStatus
        ? !!flashLinkUiStage2Mode
        : !!(uiSettings && uiSettings.flashLinkStage2Mode);
      const groundLinked = flashLinkUiRole === "ground" && flashLinkUiLinked;
      const stage1Online = flashLinkEnabled && (
        flashLinkStage1Connected ||
        (roleNode1 && (flashLinkUiLinked || transportOnline)) ||
        (groundLinked && flashLinkUiTargetNodeId === 1)
      );
      const connectedStage2 = flashLinkStage2Connected ||
        (roleNode2 && flashLinkUiLinked) ||
        (flashLinkUiRole === "ground" && flashLinkUiTargetNodeId === 2 && flashLinkUiRemoteValid);
      const stage2Online = flashLinkEnabled && stage2ModeEnabled && connectedStage2;
      const directRoute = stage2Online && flashLinkStage2Route === "direct";
      const relayRoute = stage2Online && !directRoute && stage1Online;
      const reverseRelayRoute = stage1Online &&
        flashLinkStage1Route === "relay" && stage2Online;
      const directRouteAvailable = stage2Online;
      const groundOnline = transportOnline;
      const mobileOnline = groundOnline && mobileClient && !serialConnected;
      const pcOnline = groundOnline && (!mobileClient || serialConnected);
      const currentClient = mobileClient && !serialConnected ? "mobile" : "pc";

      setDashboardCommunicationNodeState(
        "stage2",
        !stage2ModeEnabled ? "disabled" : (stage2Online ? "online" : "offline"),
        !stage2ModeEnabled
          ? "DISABLED"
          : (stage2Online
            ? (reverseRelayRoute ? "GATEWAY" : (directRoute ? "DIRECT" : "RELAY"))
            : "OFFLINE"),
        false
      );
      setDashboardCommunicationNodeState(
        "stage1",
        stage1Online ? "online" : "offline",
        stage1Online ? (reverseRelayRoute ? "RELAYED" : "LINKED") : "OFFLINE",
        false);
      setDashboardCommunicationNodeState("ground", groundOnline ? "online" : "offline", groundOnline ? "ONLINE" : "WAITING", false);
      setDashboardCommunicationNodeState("mobile", mobileOnline ? "online" : "standby", mobileOnline ? "CONNECTED" : "STANDBY", currentClient === "mobile");
      setDashboardCommunicationNodeState("pc", pcOnline ? "online" : "standby", pcOnline ? "CONNECTED" : "STANDBY", currentClient === "pc");

      setDashboardCommunicationLinkState(
        "stage2-stage1",
        (relayRoute || reverseRelayRoute)
          ? "online"
          : (stage2ModeEnabled ? "standby" : "offline"));
      setDashboardCommunicationLinkState(
        "stage2-ground",
        (directRoute || reverseRelayRoute)
          ? "online"
          : (directRouteAvailable ? "standby" : "offline")
      );
      setDashboardCommunicationLinkState(
        "stage1-ground",
        stage1Online && groundOnline && !reverseRelayRoute ? "online" : "offline");
      setDashboardCommunicationLinkState("ground-mobile", mobileOnline ? "online" : "standby");
      setDashboardCommunicationLinkState("ground-pc", pcOnline ? "online" : "standby");

      if(el.dashboardCommunicationRoute){
        el.dashboardCommunicationRoute.textContent = stage2ModeEnabled
          ? (reverseRelayRoute
            ? "2단 역중계 자동 우회 경로"
            : (directRoute ? "2단 직통 백업 경로" : "1단 중계 우선 경로"))
          : (isSingleStageMission() ? "로켓 직접 연결" : "1단 전용 · 100 Hz");
      }
      if(el.dashboardCommunicationPeer){
        el.dashboardCommunicationPeer.textContent = "PEER  " + (flashLinkUiPeer || "--");
      }
      syncDashboardStageLinkMetrics(1, true);
      syncDashboardStageLinkMetrics(2, stage2ModeEnabled);
    }
    function updateFlashLinkStatusUi(data, renderUi){
      const src = data || {};
      const shouldRender = renderUi !== false;
      const status = readFlashLinkStatusFields(src);
      const {rssiDbm, rssiAgeMs, peer} = status;
      const {wasOperational, operational} = applyFlashLinkConnectionState(src, status);
      if(shouldRender) renderFlashLinkMetrics(status, operational);
      const rssiValid = isFinite(rssiDbm) && rssiDbm > -126 &&
        (!isFinite(rssiAgeMs) || rssiAgeMs <= 6000);
      flashLinkUiRssiDbm = rssiDbm;
      flashLinkUiRssiValid = rssiValid;
      flashLinkUiPeer = peer && peer !== "--" ? peer : "--";
      if(shouldRender && el.flashLinkRssi){
        el.flashLinkRssi.textContent = rssiValid
          ? (Math.round(rssiDbm) + " dBm")
          : "-- dBm";
      }
      recordFlashLinkStatusHistory(src, status, operational, rssiValid);
      if(!shouldRender) return;
      renderFlashLinkStatus(src, peer, wasOperational, operational);
    }
    function applyFlashLinkConnectionState(src, status){
      const {
        linked, remoteValid, rxHz, lossPermille, stage2ModeEnabled,
        nodeId, targetNodeId, stage1Linked, stage2LinkedRaw, stage2Linked,
        stage1RouteRaw, stage1DirectRaw, stage1RelayRaw, stage2RouteRaw, stage2DirectRaw,
        stage2RelayRaw
      } = status;
      const wasOperational = flashLinkUiLinked &&
        (flashLinkUiRemoteValid || flashLinkUiRole === "avionics");
      flashLinkUiRole = normalizeFlashLinkRole(
        src.flash_link_role ?? src.fl_role ?? (uiSettings && uiSettings.flashLinkRole)
      );
      flashLinkUiHasStatus = true;
      flashLinkUiLinked = linked;
      flashLinkUiRemoteValid = remoteValid;
      flashLinkUiRxHz = isFinite(rxHz) ? Math.max(0, rxHz) : 0;
      flashLinkUiLossPermille = isFinite(lossPermille) ? Math.max(0, lossPermille) : 0;
      flashLinkUiNodeId = nodeId;
      flashLinkUiTargetNodeId = targetNodeId;
      flashLinkUiStage2Mode = stage2ModeEnabled;
      flashLinkRoleConfigLastConfirmedKey = flashLinkRoleConfigKey({
        role:flashLinkUiRole,
        nodeId,
        stage2Mode:stage2ModeEnabled
      });
      flashLinkStage1Connected = stage1Linked;
      flashLinkStage2Connected = stage2ModeEnabled && stage2Linked;
      if(stage1RouteRaw != null){
        const route = String(stage1RouteRaw).trim().toLowerCase();
        flashLinkStage1Route = route === "relay" ? "relay" : (route === "direct" ? "direct" : "offline");
      }
      if(stage1DirectRaw != null) flashLinkStage1DirectConnected = Number(stage1DirectRaw) !== 0;
      if(stage1RelayRaw != null) flashLinkStage1RelayConnected = Number(stage1RelayRaw) !== 0;
      if(stage1RouteRaw == null && (stage1DirectRaw != null || stage1RelayRaw != null)){
        flashLinkStage1Route = flashLinkStage1DirectConnected
          ? "direct"
          : (flashLinkStage1RelayConnected ? "relay" : "offline");
      }
      const detectedStage2 = stage2Linked || (remoteValid && targetNodeId === 2);
      if(detectedStage2){
        updateFlashLinkStage2MismatchDetection(true);
      }else if(stage2ModeEnabled || flashLinkUiRole !== "ground" || stage2LinkedRaw != null){
        updateFlashLinkStage2MismatchDetection(false);
      }
      if(stage2RouteRaw != null){
        const route = String(stage2RouteRaw).trim().toLowerCase();
        flashLinkStage2Route = route === "direct" ? "direct" : (route === "relay" ? "relay" : "offline");
      }
      if(stage2DirectRaw != null) flashLinkStage2DirectConnected = Number(stage2DirectRaw) !== 0;
      if(stage2RelayRaw != null) flashLinkStage2RelayConnected = Number(stage2RelayRaw) !== 0;
      if(stage2RouteRaw == null && (stage2DirectRaw != null || stage2RelayRaw != null)){
        flashLinkStage2Route = flashLinkStage2RelayConnected
          ? "relay"
          : (flashLinkStage2DirectConnected ? "direct" : "offline");
      }
      if(!stage2ModeEnabled){
        flashLinkStage2Route = "offline";
        flashLinkStage2DirectConnected = false;
        flashLinkStage2RelayConnected = false;
      }
      if(uiSettings && !flashLinkRoleConfigBusy && !isFlashLinkRoleConfigOpen()){
        uiSettings.flashLinkNodeId = nodeId;
        uiSettings.flashLinkTargetNodeId = targetNodeId;
        uiSettings.flashLinkStage2Mode = stage2ModeEnabled;
      }
      const avionicsRole = flashLinkUiRole === "avionics";
      const operational = linked && (remoteValid || avionicsRole);
      return {wasOperational, operational};
    }

    function renderFlashLinkMetrics(status, operational){
      const {
        flashLinkEnabled, rxHz, lossPermille, stage2ModeEnabled, stage1Linked,
        stage2Linked
      } = status;
      if(el.flashLinkStageStatus){
        const stage1 = el.flashLinkStageStatus.querySelector('[data-stage-link="1"]');
        const stage2 = el.flashLinkStageStatus.querySelector('[data-stage-link="2"]');
        if(stage1){
          stage1.classList.toggle("is-linked", stage1Linked);
          stage1.textContent = (isSingleStageMission() ? "ROCKET " : currentLang === "ko" ? "1단 " : "S1 ") +
            (stage1Linked ? "LINK" : "--");
        }
        if(stage2){
          stage2.classList.toggle("is-linked", stage2ModeEnabled && stage2Linked);
          stage2.textContent = !stage2ModeEnabled
            ? (currentLang === "ko" ? "2단 사용 안 함" : "S2 DISABLED")
            : (currentLang === "ko" ? "2단 " : "S2 ") + (stage2Linked ? "LINK" : "--");
        }
      }
      if(el.flashLinkStatus){
        el.flashLinkStatus.classList.toggle("is-linked", operational);
      }
      if(el.flashLinkStatusText){
        el.flashLinkStatusText.textContent = !flashLinkEnabled
          ? "OFF"
          : operational
          ? "LINKED"
          : "OFFLINE";
      }
      if(el.flashLinkRate){
        el.flashLinkRate.textContent = isFinite(rxHz) ? (Math.max(0, Math.round(rxHz)) + " Hz") : "-- Hz";
      }
      if(el.flashLinkLoss){
        el.flashLinkLoss.textContent = isFinite(lossPermille)
          ? ((Math.max(0, lossPermille) / 10).toFixed(1) + "%")
          : "--";
      }
    }

    function recordFlashLinkStatusHistory(src, status, operational, rssiValid){
      const {
        flashLinkEnabled, linked, remoteValid, rxHz, lossPermille,
        rssiDbm, rssiAgeMs, peer, stage2ModeEnabled, nodeId,
        targetNodeId
      } = status;
      if(flashLinkEnabled){
        recordFlashLinkChartSample({
          rssi:rssiValid ? rssiDbm : null,
          loss:isFinite(lossPermille) ? (Math.max(0, lossPermille) / 10) : null,
          hz:isFinite(rxHz) ? Math.max(0, rxHz) : null
        });
        recordDashboardStageLinkChartSample(
          flashLinkUiRole === "ground" ? targetNodeId : nodeId,
          src
        );
      }
      recordFlashLinkReportSample({
        role:flashLinkUiRole,
        stage2Mode:stage2ModeEnabled,
        linked,
        remoteValid,
        operational,
        rxHz:isFinite(rxHz) ? Math.max(0, rxHz) : null,
        lossPct:isFinite(lossPermille) ? (Math.max(0, lossPermille) / 10) : null,
        rssiDbm:rssiValid ? rssiDbm : null,
        rssiAgeMs:isFinite(rssiAgeMs) ? Math.max(0, rssiAgeMs) : null,
        peer:peer && peer !== "--" ? peer : "--",
        origin:normalizeDataOrigin(src),
        appRxHz:isFinite(Number(rxHzWindow)) ? Math.max(0, Number(rxHzWindow)) : null,
        transportOnline:!!(connOk || linked)
      }, src);
    }

    function readFlashLinkStatusFields(src){
      const flashLinkEnabled = getSettingsOperationModeValue() === "flash_link";
      const linked = Number(src.fl_link ?? src.flash_link_connected ?? 0) !== 0;
      const remoteValid = Number(src.fl_remote_valid ?? src.flash_link_remote_valid ?? 0) !== 0;
      const rxHz = Number(src.fl_rx_hz ?? src.flash_link_rx_hz);
      const lossPermille = Number(src.fl_loss_permille ?? src.flash_link_loss_permille);
      const rssiDbm = Number(src.fl_rssi_dbm ?? src.flash_link_rssi_dbm);
      const rssiAgeMs = Number(src.fl_rssi_age_ms ?? src.flash_link_rssi_age_ms);
      const peer = String(src.fl_peer ?? src.flash_link_peer ?? "").trim();
      const stage2ModeRaw = src.fl_stage2_mode ?? src.flash_link_stage2_mode;
      const stage2ModeEnabled = stage2ModeRaw == null
        ? !!(uiSettings && uiSettings.flashLinkStage2Mode)
        : Number(stage2ModeRaw) !== 0;
      const nodeId = normalizeFlashLinkNodeId(src.fl_node ?? src.flash_link_node_id ?? (uiSettings && uiSettings.flashLinkNodeId));
      const targetNodeId = normalizeFlashLinkNodeId(src.fl_target ?? src.flash_link_target_node_id ?? (uiSettings && uiSettings.flashLinkTargetNodeId));
      const stage1Linked = Number(src.fl_stage1 ?? src.flash_link_stage1_connected ?? 0) !== 0;
      const stage2LinkedRaw = src.fl_stage2 ?? src.flash_link_stage2_connected ?? null;
      const stage2Linked = Number(stage2LinkedRaw ?? 0) !== 0;
      const stage1RouteRaw = src.fl_stage1_route ?? src.flash_link_stage1_route ?? null;
      const stage1DirectRaw = src.fl_stage1_direct ?? src.flash_link_stage1_direct_connected ?? null;
      const stage1RelayRaw = src.fl_stage1_relay ?? src.flash_link_stage1_relay_connected ?? null;
      const stage2RouteRaw = src.fl_stage2_route ?? src.flash_link_stage2_route ?? null;
      const stage2DirectRaw = src.fl_stage2_direct ?? src.flash_link_stage2_direct_connected ?? null;
      const stage2RelayRaw = src.fl_stage2_relay ?? src.flash_link_stage2_relay_connected ?? null;
      return {
      flashLinkEnabled, linked, remoteValid, rxHz, lossPermille,
      rssiDbm, rssiAgeMs, peer, stage2ModeEnabled, nodeId,
      targetNodeId, stage1Linked, stage2LinkedRaw, stage2Linked, stage1RouteRaw,
      stage1DirectRaw, stage1RelayRaw, stage2RouteRaw, stage2DirectRaw, stage2RelayRaw
    };
    }

    function renderFlashLinkStatus(src, peer, wasOperational, operational){
      if(el.flashLinkPeer){
        el.flashLinkPeer.textContent = peer && peer !== "--" ? peer : "--";
      }
      if(el.flashLinkCommandStatus){
        const pending = Math.max(0, Number(src.fl_cmd_pending) || 0);
        const acked = Math.max(0, Number(src.fl_cmd_acked) || 0);
        const failed = Math.max(0, Number(src.fl_cmd_failed) || 0);
        const code = Math.max(0, Number(src.fl_cmd_last_code) || 0);
        const result = Math.max(0, Number(src.fl_cmd_last_result) || 0);
        const resultKo = ["ACK", "안전모드 거부", "처리 불가", "인자 오류", "미지원", "ARM 위험", "권한 없음"];
        const resultEn = ["ACK", "Denied: safety", "Busy", "Invalid argument", "Unsupported", "ARM unsafe", "Permission denied"];
        if(pending > 0){
          el.flashLinkCommandStatus.textContent =
            (currentLang === "ko" ? "전송 중 " : "Sending ") + pending;
        }else if(code > 0 && acked > 0){
          const labels = currentLang === "ko" ? resultKo : resultEn;
          el.flashLinkCommandStatus.textContent =
            (labels[result] || ("ERR " + result)) + " · CMD " + code;
        }else if(failed > 0){
          el.flashLinkCommandStatus.textContent =
            (currentLang === "ko" ? "전송 실패 " : "Failed ") + failed;
        }else{
          el.flashLinkCommandStatus.textContent = "--";
        }
        if(code === 27 && pending === 0 && acked > 0){
          const ackKey = code + ":" + result + ":" + acked + ":" + failed;
          if(ackKey !== lastMissionStandbyAckKey){
            lastMissionStandbyAckKey = ackKey;
            if(result === 5){
              clearSequenceWaiting();
              enforceMissionStandbySafety([]);
            }else if(result !== 0){
              clearSequenceWaiting();
              updateMissionStandbyButtonUi();
              showToast("기체가 미션 대기를 거부했습니다\n" + (["", "안전 모드가 켜져 있습니다.", "지금은 처리할 수 없습니다. 잠시 후 다시 시도하세요.", "보낸 설정이 올바르지 않습니다.", "이 펌웨어는 미션 대기를 지원하지 않습니다.", "ARM 상태가 안전하지 않습니다.", "이 보드에는 권한이 없습니다."][result] || ("알 수 없는 이유입니다. (" + result + ")")), "error", {
                key:"mission-standby-remote-rejected",
                duration:4500
              });
            }
          }
        }
      }
      if(wasOperational !== operational){
        updateMotorInfoPanel();
      }
      syncMobileBoardHeader();
      syncWelcomeConnectScreen(isVerifiedBoardTransportConnected());

      if(typeof updateFindingBuzzerUi === "function") updateFindingBuzzerUi();
    }

    // A board that does not know the chosen channel refuses it and keeps igniting on the one it has stored.
    // Returns the answer of the board, or null when the channel was not sent.
    async function syncDaqSequencePyroChannelToBoard(logIt){
      const channel = getSequenceIgnitionChannel();
      if(getCommandRefusal("/set?daq_seq_pyro=" + channel)) return null;
      const reply = await sendPyroCommand("/set?daq_seq_pyro=" + channel, !!logIt);
      if(!reply.refused) return reply;
      addLogLine("DAQ sequence pyro CH" + channel + " refused :: " + reply.reason, "ERR");
      showToast("보드가 점화 채널 CH" + channel + "을 받아들이지 않았습니다\nDAQ 시퀀스는 보드에 저장돼 있던 채널로 점화합니다. 설정에 표시된 채널을 확인하세요.", "error", {key:"daq-sequence-pyro-channel", duration:6000});
      return reply;
    }
    function getStatusMapMarkerMeta(){
      const mode = getStatusMapPopupMode();
      const kind = (mode === "flight") ? "VEHICLE" : "MOTOR";
      const mission = getStatusMapMissionName();
      const modeLabel = (mode === "flight") ? "FLIGHT" : "DAQ";
      return {modeLabel, kind, mission};
    }
    function buildStatusMapRocketHtml(){
      const meta = getStatusMapMarkerMeta();
      return "<button class=\"status-map-rocket-pill\" type=\"button\" aria-expanded=\"false\" tabindex=\"-1\">" +
        "<span class=\"status-map-rocket-circle\"><span class=\"emoji\">🚀</span><span class=\"status-map-info-icon\">i</span></span>" +
        "<span class=\"status-map-rocket-meta\">" +
          "<span class=\"status-map-rocket-kicker\">" + escapeHtmlText(meta.modeLabel) + "</span>" +
          "<span class=\"status-map-rocket-title\">" + escapeHtmlText(meta.kind) + "</span>" +
          "<span class=\"status-map-rocket-mission\">" + escapeHtmlText(meta.mission) + "</span>" +
        "</span>" +
      "</button>";
    }
    function refreshStatusMapMarkerContent(){
      if(!statusMapState.marker || !statusMapState.marker.getElement) return;
      const markerEl = statusMapState.marker.getElement();
      if(!markerEl) return;
      const meta = getStatusMapMarkerMeta();
      const kicker = markerEl.querySelector(".status-map-rocket-kicker");
      const title = markerEl.querySelector(".status-map-rocket-title");
      const mission = markerEl.querySelector(".status-map-rocket-mission");
      if(kicker) kicker.textContent = meta.modeLabel;
      if(title) title.textContent = meta.kind;
      if(mission) mission.textContent = meta.mission;
    }
    function setStatusMapMarkerExpanded(expanded){
      statusMapState.markerExpanded = !!expanded;
      if(!statusMapState.marker || !statusMapState.marker.getElement) return;
      const markerEl = statusMapState.marker.getElement();
      if(!markerEl) return;
      const pill = markerEl.querySelector(".status-map-rocket-pill");
      if(!pill) return;
      pill.classList.toggle("is-expanded", statusMapState.markerExpanded);
      pill.setAttribute("aria-expanded", statusMapState.markerExpanded ? "true" : "false");
      refreshStatusMapMarkerContent();
    }
    function statusMapSetMarker(lat, lon, opt){
      const latNum = Number(lat);
      const lonNum = Number(lon);
      if(!isFinite(latNum) || !isFinite(lonNum)) return;
      const clamped = clampStatusMapPosition(latNum, lonNum);
      const map = statusMapState.map;
      const regionChanged = getStatusMapRegion(clamped.lat, clamped.lon) !== getStatusMapRegion(statusMapState.lat, statusMapState.lon);
      statusMapState.lat = clamped.lat;
      statusMapState.lon = clamped.lon;
      if(statusMapState.marker){
        statusMapState.marker.setLatLng([clamped.lat, clamped.lon]);
      }
      updateStatusMapOfflineMarker();
      if(map && regionChanged){
        map.setMaxBounds(null);
        if(statusMapState.tileLayer) statusMapState.tileLayer.options.bounds = window.L.latLngBounds(getStatusMapRegionBounds());
      }
      if(map && (regionChanged || (opt && opt.recenter))){
        const zoomVal = opt && isFinite(Number(opt.zoom)) ? Number(opt.zoom) : map.getZoom();
        map.setView([clamped.lat, clamped.lon], zoomVal, {animate:false});
      }
      if(map && regionChanged) map.setMaxBounds(getStatusMapRegionBounds());
      updateStatusMapHud();
    }
    async function copyTextSafe(text){
      if(!text) return false;
      try{
        if(navigator.clipboard && window.isSecureContext){
          await navigator.clipboard.writeText(text);
          return true;
        }
      }catch(e){}
      try{
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        ta.style.top = "-9999px";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        return !!ok;
      }catch(e){
        return false;
      }
    }
    function extractTelemetryGeo(data, opt){
      if(!data || typeof data !== "object") return null;
      const gps = (data.gps && typeof data.gps === "object") ? data.gps : null;
      const latRaw = data.gps_lat ?? data.gpsLat ?? data.gpsLatitude ?? data.nav_lat ?? data.lat ?? data.latitude ?? data.glat ??
        (gps ? (gps.lat ?? gps.latitude ?? gps.glat ?? null) : null);
      const lonRaw = data.gps_lon ?? data.gps_lng ?? data.gpsLon ?? data.gpsLng ?? data.gpsLongitude ?? data.nav_lon ?? data.nav_lng ??
        data.lon ?? data.lng ?? data.longitude ?? data.glon ?? (gps ? (gps.lon ?? gps.lng ?? gps.longitude ?? gps.glon ?? null) : null);
      const latNum = firstFiniteNumber([latRaw]);
      const lonNum = firstFiniteNumber([lonRaw]);
      if(!isFinite(latNum) || !isFinite(lonNum)) return null;
      if(Math.abs(latNum) > 90 || Math.abs(lonNum) > 180) return null;
      if(Math.abs(latNum) < 1e-7 && Math.abs(lonNum) < 1e-7) return null;
      if(opt && opt.koreaOnly && !isStatusMapInKorea(latNum, lonNum)) return null;
      const altRaw = data.gps_alt ?? data.gpsAlt ?? data.gpsAltitude ?? data.nav_alt ?? data.alt ?? data.altitude ?? data.galt ??
        (gps ? (gps.alt ?? gps.altitude ?? gps.galt ?? null) : null);
      return {
        lat: latNum,
        lon: lonNum,
        alt: firstFiniteNumber([altRaw])
      };
    }
    function extractTelemetryLatLon(data){
      const geo = extractTelemetryGeo(data, {koreaOnly:false});
      if(!geo) return null;
      return {lat:geo.lat, lon:geo.lon};
    }
    function updateStatusMapFromTelemetry(data){
      const pos = extractTelemetryLatLon(data);
      if(!pos) return;
      const now = Date.now();
      if((now - statusMapState.lastUpdateMs) < 700 && statusMapState.hasLiveFix) return;
      statusMapState.lastUpdateMs = now;
      const shouldRecenter = !isStatusMapViewportExpanded() || !statusMapState.hasLiveFix;
      statusMapState.hasLiveFix = true;
      statusMapSetMarker(pos.lat, pos.lon, {recenter: shouldRecenter});
    }
    function getLatestIntelligentCalibrationGeo(){
      const telemetry = latestTelemetry || {};
      const cachedGeo = latestTelemetryGeo && (!latestTelemetryGeo.ts || (Date.now() - latestTelemetryGeo.ts) < 30000)
        ? latestTelemetryGeo
        : null;
      return extractTelemetryGeo(telemetry, {koreaOnly:false}) || cachedGeo;
    }
    function scheduleIntelligentCalibrationMapRefresh(){
      if(intelligentCalibrationMapState.refreshTimers.length){
        intelligentCalibrationMapState.refreshTimers.forEach(timer=>clearTimeout(timer));
      }
      intelligentCalibrationMapState.refreshTimers = [40, 140, 320, 720, 1200, 2000].map(delay=>setTimeout(()=>{
        if(intelligentCalibrationMapState.map && typeof intelligentCalibrationMapState.map.invalidateSize === "function"){
          try{
            intelligentCalibrationMapState.map.invalidateSize(false);
            if(isFinite(Number(intelligentCalibrationMapState.lastLat)) && isFinite(Number(intelligentCalibrationMapState.lastLon))){
              intelligentCalibrationMapState.map.setView(
                [Number(intelligentCalibrationMapState.lastLat), Number(intelligentCalibrationMapState.lastLon)],
                intelligentCalibrationMapState.map.getZoom() || 15,
                {animate:false}
              );
            }
          }catch(_e){}
        }
      }, delay));
    }
    function isIntelligentCalibrationOverlayOpen(){
      return !!(
        el.intelligentCalibrationOverlay &&
        !el.intelligentCalibrationOverlay.classList.contains("hidden") &&
        el.intelligentCalibrationOverlay.style.display !== "none"
      );
    }
    function getIntelligentCalibrationTileSources(){
      return STATUS_MAP_TILE_SOURCES;
    }
    function setIntelligentCalibrationTileNotice(text, visible){
      if(!el.intelligentCalibrationMapEmpty) return;
      if(text) el.intelligentCalibrationMapEmpty.textContent = text;
      el.intelligentCalibrationMapEmpty.classList.toggle("is-hidden", !visible);
    }
    function attachIntelligentCalibrationTileLayer(map, sourceIndex){
      if(!map || typeof window.L === "undefined") return false;
      const sources = getIntelligentCalibrationTileSources();
      const source = sources[sourceIndex];
      if(!source) return false;
      if(intelligentCalibrationMapState.tileFallbackTimer){
        clearTimeout(intelligentCalibrationMapState.tileFallbackTimer);
        intelligentCalibrationMapState.tileFallbackTimer = null;
      }
      if(intelligentCalibrationMapState.tileLayer){
        try{
          const oldLayer = intelligentCalibrationMapState.tileLayer;
          intelligentCalibrationMapState.tileLayer = null;
          silenceMapTileLayer(oldLayer);
          requestAnimationFrame(()=>{ try{ oldLayer.remove(); }catch(_e){} });
        }catch(_e){}
      }
      intelligentCalibrationMapState.tileSourceIndex = sourceIndex;
      intelligentCalibrationMapState.tileLoadCount = 0;
      intelligentCalibrationMapState.tileErrorCount = 0;
      const opt = {noWrap:true, minZoom:3, maxZoom:19, attribution:source.attribution};
      if(source.subdomains) opt.subdomains = source.subdomains;
      const layer = window.L.tileLayer(source.url, opt);
      const tryNext = ()=>{
        if(intelligentCalibrationMapState.tileLayer !== layer || intelligentCalibrationMapState.tileLoadCount > 0) return;
        const nextIndex = sourceIndex + 1;
        if(nextIndex < sources.length){
          attachIntelligentCalibrationTileLayer(map, nextIndex);
          return;
        }
        setIntelligentCalibrationTileNotice("지도 배경을 불러오지 못했습니다. 좌표는 수신 중입니다.", true);
      };
      layer.on("tileload", ()=>{
        intelligentCalibrationMapState.tileLoadCount += 1;
        setIntelligentCalibrationTileNotice("", false);
      });
      layer.on("tileerror", ()=>{
        intelligentCalibrationMapState.tileErrorCount += 1;
        if(intelligentCalibrationMapState.tileErrorCount >= 2){
          tryNext();
        }
      });
      layer.on("load", ()=>{
        if(intelligentCalibrationMapState.tileLoadCount === 0) tryNext();
      });
      intelligentCalibrationMapState.tileLayer = layer;
      layer.addTo(map);
      setIntelligentCalibrationTileNotice("지도 타일 로딩중…", true);
      intelligentCalibrationMapState.tileFallbackTimer = setTimeout(tryNext, 1400);
      return true;
    }
    function initIntelligentCalibrationMap(){
      if(!el.intelligentCalibrationMap) return false;
      ensureStatusMapLeafletCss();
      if(statusMapState.leafletLoadFailed) return false;
      if(typeof window.L === "undefined"){
        tryLoadStatusMapLeafletScript();
        return false;
      }
      patchStatusMapLeafletSafety();
      if(intelligentCalibrationMapState.map) return true;
      const map = window.L.map(el.intelligentCalibrationMap, {
        zoomControl:false,
        attributionControl:true,
        minZoom:3,
        maxZoom:19,
        fadeAnimation:false,
        zoomAnimation:false,
        markerZoomAnimation:false
      }).setView([STATUS_MAP_DEFAULT.lat, STATUS_MAP_DEFAULT.lon], STATUS_MAP_DEFAULT.zoom);
      if(map.attributionControl) map.attributionControl.setPrefix(false);
      attachIntelligentCalibrationTileLayer(map, 0);
      const markerIcon = window.L.divIcon({
        className: "",
        html: "<div class=\"intelligent-calibration-marker\"></div>",
        iconSize: [18, 18],
        iconAnchor: [9, 9]
      });
      intelligentCalibrationMapState.marker = window.L.marker([STATUS_MAP_DEFAULT.lat, STATUS_MAP_DEFAULT.lon], {icon:markerIcon}).addTo(map);
      intelligentCalibrationMapState.map = map;
      scheduleIntelligentCalibrationMapRefresh();
      return true;
    }
    function updateIntelligentCalibrationMap(){
      const geo = getLatestIntelligentCalibrationGeo();
      const hasGeo = !!geo && isFinite(Number(geo.lat)) && isFinite(Number(geo.lon));
      if(el.intelligentCalibrationCoordText){
        el.intelligentCalibrationCoordText.textContent = hasGeo
          ? (Number(geo.lat).toFixed(6) + ", " + Number(geo.lon).toFixed(6))
          : "GPS 대기중";
      }
      if(!hasGeo){
        setIntelligentCalibrationTileNotice("GPS 좌표가 들어오면 현재 위치가 표시됩니다.", true);
      }
      if(!hasGeo){
        return;
      }
      const lat = Number(geo.lat);
      const lon = Number(geo.lon);
      const overlayOpen = isIntelligentCalibrationOverlayOpen();
      if(!overlayOpen){
        return;
      }
      if(el.intelligentCalibrationMap){
        const rect = el.intelligentCalibrationMap.getBoundingClientRect();
        if(rect.width < 40 || rect.height < 40){
          scheduleIntelligentCalibrationMapRefresh();
          return;
        }
      }
      if(!initIntelligentCalibrationMap()){
        if(overlayOpen && !intelligentCalibrationMapState.retryTimer && !statusMapState.leafletLoadFailed){
          intelligentCalibrationMapState.retryTimer = setTimeout(()=>{
            intelligentCalibrationMapState.retryTimer = null;
            updateIntelligentCalibrationMap();
          }, 650);
        }
        return;
      }
      const moved =
        Math.abs(Number(intelligentCalibrationMapState.lastLat) - lat) > 0.00001 ||
        Math.abs(Number(intelligentCalibrationMapState.lastLon) - lon) > 0.00001;
      intelligentCalibrationMapState.lastLat = lat;
      intelligentCalibrationMapState.lastLon = lon;
      const ll = [lat, lon];
      if(intelligentCalibrationMapState.marker){
        intelligentCalibrationMapState.marker.setLatLng(ll);
      }
      if(intelligentCalibrationMapState.map && moved){
        intelligentCalibrationMapState.map.setView(ll, 15, {animate:false});
      }
      scheduleIntelligentCalibrationMapRefresh();
    }
    function updateGyroPathFromTelemetry(data, nowMs, chartSample){
      const now = nowMs || Date.now();
      return updateGyroPathFusion(data, now, chartSample);
    }
    function resetQuickFlightMetricsState(){
      quickFlightMetrics.originGeoAlt = NaN;
      // Use first valid pressure sample as baseline for relative altitude.
      quickFlightMetrics.originPressureMpa = NaN;
      quickFlightMetrics.lastLat = NaN;
      quickFlightMetrics.lastLon = NaN;
      quickFlightMetrics.lastAlt = NaN;
      quickFlightMetrics.lastMs = 0;
      quickFlightMetrics.speedMps = NaN;
      resetDerivedFlightPhase();
    }
    function resetDerivedFlightPhase(){
      derivedFlightPhase.phase = FLIGHT_PHASES.PRE_FLIGHT;
      derivedFlightPhase.candidate = "";
      derivedFlightPhase.candidateCount = 0;
      derivedFlightPhase.lastAltM = NaN;
      derivedFlightPhase.lastMs = 0;
      derivedFlightPhase.verticalSpeedMps = NaN;
    }
    function commitDerivedFlightPhase(candidate){
      if(!candidate || candidate === derivedFlightPhase.phase){
        derivedFlightPhase.candidate = "";
        derivedFlightPhase.candidateCount = 0;
        return;
      }
      if(derivedFlightPhase.candidate === candidate){
        derivedFlightPhase.candidateCount += 1;
      }else{
        derivedFlightPhase.candidate = candidate;
        derivedFlightPhase.candidateCount = 1;
      }
      if(derivedFlightPhase.candidateCount >= FLIGHT_PHASE_STABLE_SAMPLES){
        derivedFlightPhase.phase = candidate;
        derivedFlightPhase.candidate = "";
        derivedFlightPhase.candidateCount = 0;
      }
    }
    function readFirmwareFlightPhase(data){
      if(!data || typeof data !== "object") return null;
      let phase = typeof data.flight_phase === "string"
        ? data.flight_phase.trim().toUpperCase()
        : "";
      if(!Object.prototype.hasOwnProperty.call(FLIGHT_PHASE_LABELS, phase)){
        const rawCode = data.flight_phase_code;
        const code = rawCode != null ? Number(rawCode) : NaN;
        phase = Number.isInteger(code) && code >= 0 && code < FLIGHT_PHASE_CODE_NAMES.length
          ? FLIGHT_PHASE_CODE_NAMES[code]
          : "";
      }
      if(!phase) return null;
      const verticalSpeedMps = readTelemetryVerticalSpeedMps(data);
      const apogeeM = Number(data.apogee_m);
      return {
        phase,
        label:FLIGHT_PHASE_LABELS[phase] || phase,
        status:FLIGHT_PHASE_STATUS[phase] || null,
        verticalSpeedMps:isFinite(verticalSpeedMps) ? verticalSpeedMps : NaN,
        apogeeM:isFinite(apogeeM) ? apogeeM : NaN,
        source:"firmware"
      };
    }
    function readTelemetryVerticalSpeedMps(data){
      if(!data || typeof data !== "object") return NaN;
      return firstFiniteNumber([
        data.vertical_speed_mps, data.verticalSpeedMps,
        data.flight_vertical_speed_mps, data.flightVerticalSpeedMps,
        data.climb_rate_mps, data.climbRateMps
      ]);
    }
    function updateDerivedFlightPhase(altitudeM, speedMps, specificForceG, nowMs){
      const now = nowMs || Date.now();
      const alt = Number(altitudeM);
      let verticalSpeed = NaN;
      if(isFinite(alt) && isFinite(derivedFlightPhase.lastAltM) && derivedFlightPhase.lastMs > 0){
        const dtSec = (now - derivedFlightPhase.lastMs) / 1000;
        if(isFinite(dtSec) && dtSec >= 0.04 && dtSec <= 2.5){
          const rawVerticalSpeed = (alt - derivedFlightPhase.lastAltM) / dtSec;
          if(isFinite(rawVerticalSpeed)){
            if(isFinite(derivedFlightPhase.verticalSpeedMps)){
              derivedFlightPhase.verticalSpeedMps += (rawVerticalSpeed - derivedFlightPhase.verticalSpeedMps) * 0.35;
            }else{
              derivedFlightPhase.verticalSpeedMps = rawVerticalSpeed;
            }
            verticalSpeed = derivedFlightPhase.verticalSpeedMps;
          }
        }
      }
      if(isFinite(alt)){
        derivedFlightPhase.lastAltM = alt;
        derivedFlightPhase.lastMs = now;
      }
      if(!isFinite(verticalSpeed) && isFinite(derivedFlightPhase.verticalSpeedMps)){
        verticalSpeed = derivedFlightPhase.verticalSpeedMps;
      }

      const fallbackSpeed = Number(speedMps);
      let climbSpeed = isFinite(verticalSpeed)
        ? verticalSpeed
        : (isFinite(fallbackSpeed) ? fallbackSpeed : NaN);
      if(isFinite(verticalSpeed) && verticalSpeed > 0 && isFinite(fallbackSpeed)){
        climbSpeed = Math.max(verticalSpeed, fallbackSpeed);
      }
      const absVelocity = isFinite(verticalSpeed)
        ? Math.abs(verticalSpeed)
        : (isFinite(fallbackSpeed) ? Math.abs(fallbackSpeed) : NaN);
      const specificForceMps2 = isFinite(Number(specificForceG))
        ? Math.abs(Number(specificForceG) * FLIGHT_PHASE_GRAVITY_MPS2)
        : NaN;

      const phase = derivedFlightPhase.phase;
      let candidate = "";
      if(phase === FLIGHT_PHASES.PRE_FLIGHT){
        if((isFinite(alt) && alt > 5) || (isFinite(climbSpeed) && climbSpeed > 5)){
          candidate = FLIGHT_PHASES.POWERED_FLIGHT;
        }
      }else if(phase === FLIGHT_PHASES.POWERED_FLIGHT){
        if(isFinite(specificForceMps2) &&
           specificForceMps2 < (0.35 * FLIGHT_PHASE_GRAVITY_MPS2) &&
           isFinite(climbSpeed) && climbSpeed > 3){
          candidate = FLIGHT_PHASES.COASTING;
        }
      }else if(phase === FLIGHT_PHASES.COASTING){
        if(isFinite(verticalSpeed) && verticalSpeed < -0.5 && isFinite(alt) && alt > 15){
          candidate = FLIGHT_PHASES.DESCENT;
        }
      }else if(phase === FLIGHT_PHASES.DESCENT){
        if(isFinite(absVelocity) && absVelocity < 1 && isFinite(alt) && alt < 10){
          candidate = FLIGHT_PHASES.LANDED;
        }
      }
      commitDerivedFlightPhase(candidate);
      return {
        phase: derivedFlightPhase.phase,
        label: FLIGHT_PHASE_LABELS[derivedFlightPhase.phase] || derivedFlightPhase.phase,
        status: FLIGHT_PHASE_STATUS[derivedFlightPhase.phase] || null,
        verticalSpeedMps: verticalSpeed,
        axialAccelMps2:specificForceMps2,
        source:"ui_fallback"
      };
    }
    function readTelemetryActualSpeedMps(data){
      if(!data || typeof data !== "object") return NaN;
      const east = Number(
        data.velocity_e_mps ?? data.velocityEastMps ??
        data.vel_e_mps ?? data.velEastMps
      );
      const north = Number(
        data.velocity_n_mps ?? data.velocityNorthMps ??
        data.vel_n_mps ?? data.velNorthMps
      );
      const up = Number(
        data.velocity_u_mps ?? data.velocityUpMps ??
        data.vel_u_mps ?? data.velUpMps
      );
      if(isFinite(east) && isFinite(north) && isFinite(up)){
        return Math.hypot(east, north, up);
      }

      const groundSpeedCandidates = [
        data.gps_speed_mps, data.gpsSpeedMps,
        data.ground_speed_mps, data.groundSpeedMps,
        data.gps_speed, data.gpsSpeed
      ];
      for(let i=0;i<groundSpeedCandidates.length;i++){
        const raw = groundSpeedCandidates[i];
        if(raw == null || (typeof raw === "string" && raw.trim() === "")) continue;
        const groundSpeed = Number(raw);
        if(!isFinite(groundSpeed)) continue;
        const verticalSpeed = readTelemetryVerticalSpeedMps(data);
        return isFinite(verticalSpeed)
          ? Math.hypot(groundSpeed, verticalSpeed)
          : Math.abs(groundSpeed);
      }

      const totalSpeedCandidates = [
        data.actual_speed_mps, data.actualSpeedMps,
        data.speed_mps, data.speedMps,
        data.speed, data.spd, data.vel, data.v
      ];
      for(let i=0;i<totalSpeedCandidates.length;i++){
        const raw = totalSpeedCandidates[i];
        if(raw == null) continue;
        if(typeof raw === "string" && raw.trim() === "") continue;
        const val = Number(raw);
        if(isFinite(val)) return Math.abs(val);
      }
      return NaN;
    }
    function readQuickTelemetrySpeedMps(data){
      const actualSpeedMps = readTelemetryActualSpeedMps(data);
      if(isFinite(actualSpeedMps)) return actualSpeedMps;
      return NaN;
    }
    function getQuickFlightMetrics(data, nowMs){
      const now = nowMs || Date.now();
      let altitudeM = NaN;
      let speedMps = readTelemetryActualSpeedMps(data);
      const hasRecordedSpeedMps = isFinite(speedMps);
      const useSimFlightMetrics = !!(simEnabled && !isReplayDataSourceActive && simState);

      if(useSimFlightMetrics){
        if(isFinite(simState.altM)) altitudeM = simState.altM;
        const vE = Number(simState.velE);
        const vN = Number(simState.velN);
        const vU = Number(simState.velU);
        if(!isFinite(speedMps) && isFinite(vE) && isFinite(vN) && isFinite(vU)){
          speedMps = Math.hypot(vE, vN, vU);
        }
      }
      if(!isFinite(altitudeM) && data && typeof data === "object"){
        const altCandidates = [
          isReplayDataSourceActive ? data.altitude_corrected_m : null,
          data.alt_m, data.altitude_m,
          data.baro_alt_m, data.baroAltitudeM,
          data.altitude, data.alt
        ];
        for(let i=0;i<altCandidates.length;i++){
          const raw = altCandidates[i];
          if(raw == null) continue;
          if(typeof raw === "string" && raw.trim() === "") continue;
          const val = Number(raw);
          if(isFinite(val)){
            altitudeM = val;
            break;
          }
        }
      }

      // Fallback: derive relative altitude from absolute barometric pressure (BMP388).
      if(!isFinite(altitudeM) && data && typeof data === "object"){
        const pressureMpa = parseBaroPressureMpa(data);
        if(isFinite(pressureMpa) && pressureMpa > 0.03 && pressureMpa < 0.2){
          if(!isFinite(quickFlightMetrics.originPressureMpa) || !(quickFlightMetrics.originPressureMpa > 0)){
            quickFlightMetrics.originPressureMpa = pressureMpa;
            altitudeM = 0;
          }else{
            const p0 = quickFlightMetrics.originPressureMpa;
            const ratio = pressureMpa / p0;
            if(isFinite(ratio) && ratio > 0){
              const h = 44330.0 * (1.0 - Math.pow(ratio, 0.19029495718363465));
              if(isFinite(h)){
                altitudeM = (Math.abs(h) < 0.05) ? 0 : h;
              }
            }
          }
        }
      }

      const geo = extractTelemetryGeo(data, {koreaOnly:false}) ||
        (useSimFlightMetrics && simState && simState.lastGeo ? simState.lastGeo : null);
      if(geo){
        if(isFinite(geo.alt) && !isFinite(altitudeM)){
          if(!isFinite(quickFlightMetrics.originGeoAlt)) quickFlightMetrics.originGeoAlt = geo.alt;
          altitudeM = isFinite(quickFlightMetrics.originGeoAlt)
            ? (geo.alt - quickFlightMetrics.originGeoAlt)
            : geo.alt;
        }

        const geoChanged =
          !isFinite(quickFlightMetrics.lastLat) ||
          !isFinite(quickFlightMetrics.lastLon) ||
          Math.abs(geo.lat - quickFlightMetrics.lastLat) > 0.00000001 ||
          Math.abs(geo.lon - quickFlightMetrics.lastLon) > 0.00000001 ||
          (isFinite(geo.alt) && isFinite(quickFlightMetrics.lastAlt) &&
            Math.abs(geo.alt - quickFlightMetrics.lastAlt) > 0.01);
        if(
          geoChanged &&
          isFinite(quickFlightMetrics.lastLat) &&
          isFinite(quickFlightMetrics.lastLon) &&
          quickFlightMetrics.lastMs > 0
        ){
          const dtSec = (now - quickFlightMetrics.lastMs) / 1000;
          if(isFinite(dtSec) && dtSec > 0.08 && dtSec < 4){
            const latAvg = ((geo.lat + quickFlightMetrics.lastLat) * 0.5) * DEG_TO_RAD;
            const dNorth = (geo.lat - quickFlightMetrics.lastLat) * 111320;
            const dEast = (geo.lon - quickFlightMetrics.lastLon) * (111320 * Math.cos(latAvg));
            const dUp = (isFinite(geo.alt) && isFinite(quickFlightMetrics.lastAlt))
              ? (geo.alt - quickFlightMetrics.lastAlt)
              : 0;
            const rawSpeed = Math.hypot(dNorth, dEast, dUp) / dtSec;
            if(isFinite(rawSpeed)){
              if(isFinite(quickFlightMetrics.speedMps)){
                quickFlightMetrics.speedMps += (rawSpeed - quickFlightMetrics.speedMps) * 0.34;
              }else{
                quickFlightMetrics.speedMps = rawSpeed;
              }
              if(!isFinite(speedMps)) speedMps = quickFlightMetrics.speedMps;
            }
          }
        }

        if(geoChanged){
          quickFlightMetrics.lastLat = geo.lat;
          quickFlightMetrics.lastLon = geo.lon;
          quickFlightMetrics.lastAlt = isFinite(geo.alt) ? geo.alt : NaN;
          quickFlightMetrics.lastMs = now;
        }
      }

      if(!hasRecordedSpeedMps && gyroPathState && gyroPathState.fusionReady){
        const fusionSpeed = Math.hypot(
          Number(gyroPathState.fusionVelX),
          Number(gyroPathState.fusionVelY),
          Number(gyroPathState.fusionVelZ)
        );
        if(isFinite(fusionSpeed)) speedMps = fusionSpeed;
      }
      if(!isFinite(speedMps) && isFinite(quickFlightMetrics.speedMps)){
        speedMps = quickFlightMetrics.speedMps;
      }
      return {altitudeM, speedMps};
    }
    function updateQuickMetricLabels(){
      const inFlightMode = isFlightModeUi();
      const primaryLabel = inFlightMode ? "Altitude" : "Thrust";
      const secondaryLabel = inFlightMode ? "Speed" : "Pressure";
      if(el.quickMetricPrimaryLabel){
        el.quickMetricPrimaryLabel.textContent = primaryLabel;
      }
      if(el.quickMetricSecondaryLabel){
        el.quickMetricSecondaryLabel.textContent = secondaryLabel;
      }
      if(el.gyro3dHudMetricPrimaryLabel) el.gyro3dHudMetricPrimaryLabel.textContent = primaryLabel;
      if(el.gyro3dHudMetricSecondaryLabel) el.gyro3dHudMetricSecondaryLabel.textContent = secondaryLabel;
    }
    function formatQuickGyroDeg(value){
      const deg = Number(value);
      if(!isFinite(deg)){
        return `<span class="num">0.0</span><span class="unit">deg</span>`;
      }
      return `<span class="num">${deg.toFixed(1)}</span><span class="unit">deg</span>`;
    }
    // The app does not fire the motor of a one-stage rocket: there is no ignition delay, except in a ground burn test.
    function syncIgnitionDelayVisibility(){
      document.body.classList.toggle("ignition-delay-unused", isSingleStageMission() && getOperationModeValue() !== "daq");
    }
    function updateQuickAuxLabels(){
      const inFlightMode = isFlightModeUi();
      syncIgnitionDelayVisibility();
      const quickRelay2Item = el.quickRelay2 ? el.quickRelay2.closest(".item") : null;
      if(el.quickDelayLabel){
        el.quickDelayLabel.innerHTML = `<span class="label-icon"></span>${t("labelDelay")}`;
      }
      if(el.quickMetricDelayLabel){
        el.quickMetricDelayLabel.textContent = t("labelDelay");
      }
      if(el.quickBurnLabel){
        el.quickBurnLabel.innerHTML = `<span class="label-icon"></span>${inFlightMode ? t("labelAttitudeY") : "Burn"}`;
      }
      if(el.quickRelay1Label){
        el.quickRelay1Label.innerHTML = `<span class="label-icon"></span>PYRO`;
      }
      if(el.quickRelay2Label){
        el.quickRelay2Label.innerHTML = `<span class="label-icon"></span>${t("labelAttitudeX")}`;
      }
      if(el.quickHxHzLabel){
        el.quickHxHzLabel.innerHTML = `<span class="label-icon"></span>${inFlightMode ? "FLASH MEMORY" : "LOADCELL"}`;
      }
      if(el.quickNullLabel){
        el.quickNullLabel.innerHTML = `<span class="label-icon"></span>${inFlightMode ? t("labelAttitudeZ") : "FLASH MEMORY"}`;
      }
      if(quickRelay2Item){
        quickRelay2Item.classList.toggle("hidden", !inFlightMode);
      }
      if(inFlightMode){
        if(el.quickRelay2) el.quickRelay2.innerHTML = formatQuickGyroDeg(NaN);
        if(el.quickHxHz) el.quickHxHz.innerHTML = `<span class="num">--</span>`;
        if(el.quickNullValue) el.quickNullValue.innerHTML = formatQuickGyroDeg(NaN);
      }else{
        if(el.quickHxHz) el.quickHxHz.innerHTML = `<span class="num">--</span><span class="unit">Hz</span>`;
        if(el.quickNullValue){
          el.quickNullValue.innerHTML = `<span class="num">--</span>`;
        }
      }
    }
    function buildPhoneLandscapeMetricCaption(metricHtml, fallback){
      if(!metricHtml) return fallback || "--";
      const temp = document.createElement("div");
      temp.innerHTML = metricHtml;
      const num = temp.querySelector(".num") ? temp.querySelector(".num").textContent.trim() : temp.textContent.trim();
      const unit = temp.querySelector(".unit") ? temp.querySelector(".unit").textContent.trim().toLowerCase() : "";
      const value = [num, unit].filter(Boolean).join(" ").trim();
      return value ? ("max " + value) : (fallback || "--");
    }
    function syncExpandedQuickMetrics(){
      const primaryHtml = el.thrust ? el.thrust.innerHTML : "--";
      const secondaryHtml = el.pressure ? el.pressure.innerHTML : "--";
      const primaryAlert = !!(el.thrust && el.thrust.closest(".status-metric") && el.thrust.closest(".status-metric").classList.contains("is-alert"));
      const secondaryAlert = !!(el.pressure && el.pressure.closest(".status-metric") && el.pressure.closest(".status-metric").classList.contains("is-alert"));
      const phoneFlightMode = isPhoneLandscapeLayout() && isFlightModeUi();

      if(el.gyro3dHudMetricPrimaryValue) el.gyro3dHudMetricPrimaryValue.innerHTML = primaryHtml;
      if(el.gyro3dHudMetricSecondaryValue) el.gyro3dHudMetricSecondaryValue.innerHTML = secondaryHtml;

      if(phoneFlightMode){
        const primaryCaption = buildPhoneLandscapeMetricCaption(primaryHtml, "max --");
        const secondaryCaption = buildPhoneLandscapeMetricCaption(secondaryHtml, "max --");
        if(el.gyro3dHudMetricPrimaryLabel) el.gyro3dHudMetricPrimaryLabel.textContent = primaryCaption;
        if(el.gyro3dHudMetricSecondaryLabel) el.gyro3dHudMetricSecondaryLabel.textContent = secondaryCaption;
      }

      if(el.gyro3dHudMetricPrimaryCard) el.gyro3dHudMetricPrimaryCard.classList.toggle("is-alert", primaryAlert);
      if(el.gyro3dHudMetricSecondaryCard) el.gyro3dHudMetricSecondaryCard.classList.toggle("is-alert", secondaryAlert);
    }
    function syncExpandedHud(){
      updateQuickMetricLabels();
      syncExpandedQuickMetrics();
      syncGyroExpandedHud();
    }
    function refreshStatusMapSize(){
      if(isStatusMapViewportExpanded()){
        updateStatusMapExpandedViewportBounds();
      }
      if(!statusMapState.map) return;
      try{
        // invalidateSize is sufficient after a portal/layout move. Calling
        // setView + redraw here tears down valid tiles and creates a visible
        // blank frame every time the map card changes size.
        statusMapState.map.invalidateSize({
          animate:false,
          // Preserve the geographic center while the card is moved into or
          // out of the fullscreen portal.
          pan:true,
          debounceMoveend:true
        });
      }catch(e){}
    }
    function ensureStatusMapTileLayerVisible(){
      if(!el.statusMap) return;
      if(!statusMapState.map){
        try{ initStatusMap(); }catch(e){}
      }
      if(!statusMapState.map || typeof window.L === "undefined"){
        if(isStatusMapViewportExpanded()) setStatusMapTileOffline(true);
        return;
      }
      const expanded = isStatusMapViewportExpanded();
      const tileCount = el.statusMap.querySelectorAll(".leaflet-tile").length;
      if(!expanded && tileCount > 0) return;
      if(expanded && tileCount > 0) return;
      try{
        const sourceIndex = statusMapState.tileSourceIndex >= 0 ? statusMapState.tileSourceIndex : 0;
        attachStatusMapTileLayer(statusMapState.map, sourceIndex);
        if(statusMapState.hasLiveFix){
          statusMapSetMarker(statusMapState.lat, statusMapState.lon, {recenter:true});
        }else{
          resetStatusMapToHome();
        }
        requestAnimationFrame(()=>{
          refreshStatusMapSize();
        });
      }catch(e){}
    }
    function forceStatusMapExpandedReflow(){
      if(!statusMapState.map){
        try{ initStatusMap(); }catch(e){}
      }
      if(!statusMapState.map){
        if(isStatusMapViewportExpanded()) setStatusMapTileOffline(true);
        return;
      }
      try{
        refreshStatusMapSize();
        ensureStatusMapTileLayerVisible();
      }catch(e){}
    }
    function scheduleStatusMapRefresh(){
      if(statusMapRefreshRaf) cancelAnimationFrame(statusMapRefreshRaf);
      statusMapRefreshRaf = requestAnimationFrame(()=>{
        statusMapRefreshRaf = null;
        refreshStatusMapSize();
      });
      if(statusMapRefreshTimers.length){
        statusMapRefreshTimers.forEach(timer=>clearTimeout(timer));
      }
      // One post-layout pass and one transition-settle pass are enough. The
      // previous five redraw passes repeatedly discarded loaded map tiles.
      statusMapRefreshTimers = [90, 280].map(delay=>setTimeout(refreshStatusMapSize, delay));
    }
    function scheduleStatusMapExpandedReflow(){
      requestAnimationFrame(forceStatusMapExpandedReflow);
      [120, 360].forEach(delay=>{
        setTimeout(forceStatusMapExpandedReflow, delay);
      });
    }
    function initStatusMap(){
      if(!el.statusMap || statusMapState.map) return;
      bindStatusMapViewportInteractions();
      bindStatusMapControls();
      ensureStatusMapLeafletCss();
      if(typeof window.L === "undefined"){
        tryLoadStatusMapLeafletScript();
        console.warn("Status map init pending: Leaflet unavailable.");
        updateStatusMapHud();
        return;
      }
      patchStatusMapLeafletSafety();
      statusMapState.leafletLoadFailed = false;
      statusMapState.tileLoadCount = 0;
      statusMapState.tileErrorCount = 0;
      statusMapState.tileLayer = null;
      clearStatusMapTileProbeTimer();
      setStatusMapTileOffline(false);
      el.statusMap.innerHTML = "";
      const map = window.L.map(el.statusMap, {
        zoomControl:false,
        attributionControl:true,
        maxBounds:getStatusMapRegionBounds(),
        maxBoundsViscosity:1.0,
        minZoom:6,
        maxZoom:19,
        wheelDebounceTime:80,
        wheelPxPerZoomLevel:90,
        fadeAnimation:false,
        zoomAnimation:false,
        markerZoomAnimation:false
      }).setView(
        [statusMapState.lat, statusMapState.lon],
        statusMapState.zoom
      );
      if(map.attributionControl) map.attributionControl.setPrefix(false);
      if(!attachStatusMapTileLayer(map, 0)){
        setStatusMapTileOffline(true);
      }
      const rocketIcon = window.L.divIcon({
        className: "status-map-rocket-icon",
        html: buildStatusMapRocketHtml(),
        iconSize: [44, 44],
        iconAnchor: [22, 44]
      });
      const marker = window.L.marker([statusMapState.lat, statusMapState.lon], {icon:rocketIcon}).addTo(map);
      statusMapState.markerExpanded = false;
      marker.on("click",(ev)=>{
        if(ev && ev.originalEvent){
          if(ev.originalEvent.preventDefault) ev.originalEvent.preventDefault();
          if(ev.originalEvent.stopPropagation) ev.originalEvent.stopPropagation();
        }
        setStatusMapMarkerExpanded(!statusMapState.markerExpanded);
      });
      statusMapState.map = map;
      statusMapState.marker = marker;
      refreshStatusMapMarkerContent();
      setStatusMapMarkerExpanded(false);
      map.on("click", ()=>{
        setStatusMapMarkerExpanded(false);
      });
      map.on("zoomend", ()=>{
        statusMapState.zoom = map.getZoom();
        updateStatusMapHud();
      });
      map.on("moveend", ()=>{
        updateStatusMapHud();
      });
      syncStatusMapInteractionMode();
      startStatusMapUserLocationWatch();
      updateStatusMapHud();
      scheduleStatusMapRefresh();
      if(window.ResizeObserver && el.statusMapViewport && !statusMapResizeObserver){
        statusMapResizeObserver = new ResizeObserver(()=>{ scheduleStatusMapRefresh(); });
        statusMapResizeObserver.observe(el.statusMapViewport);
      }
    }

    function syncCountdownInlineStatus(){
      if(!el.countdownInlineStatus || !el.countdownInlineStatusText || !el.countdownInlineStatusPill) return;
      const statusTextRaw = (el.statusText && el.statusText.textContent) ? el.statusText.textContent.trim() : "";
      const statusText = statusTextRaw;
      const pillText = (el.statusPill && el.statusPill.textContent) ? el.statusPill.textContent.trim() : "";

      if(statusText){
        el.countdownInlineStatusText.textContent = statusText;
      }

      const pillClasses = ["countdown-inline-status-pill"];
      if(el.statusPill){
        const clsList = (el.statusPill.className || "").split(/\s+/);
        for(const cls of clsList){
          if(!cls || cls === "hidden") continue;
          if(/^status-/.test(cls)) pillClasses.push(cls);
        }
      }
      el.countdownInlineStatusPill.className = pillClasses.join(" ");

      if(pillText){
        el.countdownInlineStatusPill.textContent = pillText;
        el.countdownInlineStatusPill.classList.remove("hidden");
      }else{
        el.countdownInlineStatusPill.textContent = "";
        el.countdownInlineStatusPill.classList.add("hidden");
      }

      const hasContent = !!(statusText || pillText);
      el.countdownInlineStatus.classList.toggle("hidden", !hasContent);
      syncExpandedHud();
    }

    function syncGyroExpandedHud(){
      if(!el.gyro3dHudCountdown || !el.gyro3dHudStatusText || !el.gyro3dHudStatusPill || !el.gyro3dHudConn || !el.gyro3dHudBattery) return;
      if(el.gyro3dHudTitle) el.gyro3dHudTitle.textContent = "3D FLIGHT";

      const countdownText = (el.countdown && el.countdown.textContent) ? el.countdown.textContent.trim() : "T- --:--:--";
      const statusTextRaw = (el.statusText && el.statusText.textContent) ? el.statusText.textContent.trim() : "";
      const statusText = statusTextRaw;
      const pillTextRaw = (el.statusPill && el.statusPill.textContent) ? el.statusPill.textContent.trim() : "";
      const connText = (el.connStatusText && el.connStatusText.textContent) ? el.connStatusText.textContent.trim() : (connOk ? "CONNECTED · -- Hz" : "DISCONNECTED · -- Hz");
      const pathMeta = getGyroPathSourceMeta();
      const battText = (el.batteryStatus && el.batteryStatus.textContent) ? el.batteryStatus.textContent.trim() : "--%";
      const compactConnText = connOk ? (((rxHzWindow > 0 && isFinite(rxHzWindow)) ? rxHzWindow.toFixed(0) : "--") + "Hz") : "--Hz";
      const compactBatteryText = battText.replace(/[^0-9]/g, "").slice(0, 3) || "--";
      const compactTimeText = getCompactHudClockText();
      const showCompactClock = !!(sequenceActive || isFirmwareSequenceRunningState(currentSt) || localTplusActive);
      const pathText = pathMeta.show ? (pathMeta.label + " " + pathMeta.confidence) : "";
      const statusDisplayText = pathText ? ((statusText || "--") + " · " + pathText) : (statusText || "--");
      const connDisplayText = pathMeta.lowConfidence ? ((connText || "--") + " · EST") : (connText || "--");

      el.gyro3dHudCountdown.textContent = /\d+:\d{2}/.test(countdownText)
        ? formatMobileSequenceTime(countdownText)
        : "준비";
      el.gyro3dHudStatusText.textContent = statusDisplayText;
      el.gyro3dHudConn.textContent = connDisplayText;
      el.gyro3dHudBattery.textContent = battText || "--%";
      if(el.gyro3dHudConnCompact) el.gyro3dHudConnCompact.textContent = compactConnText;
      if(el.gyro3dHudBatteryCompact) el.gyro3dHudBatteryCompact.textContent = compactBatteryText;
      if(el.gyro3dHudTimeCompact) el.gyro3dHudTimeCompact.textContent = compactTimeText;
      if(el.gyro3dHudClockCompact) el.gyro3dHudClockCompact.classList.toggle("hidden", !showCompactClock);

      const pillClasses = ["countdown-inline-status-pill", "gyro3d-expanded-hud-pill"];
      if(el.statusPill){
        const clsList = (el.statusPill.className || "").split(/\s+/);
        for(const cls of clsList){
          if(!cls || cls === "hidden") continue;
          if(/^status-/.test(cls)) pillClasses.push(cls);
        }
      }
      el.gyro3dHudStatusPill.className = pillClasses.join(" ");
      if(pillTextRaw){
        el.gyro3dHudStatusPill.textContent = pillTextRaw;
        el.gyro3dHudStatusPill.classList.remove("hidden");
      }else{
        el.gyro3dHudStatusPill.textContent = "--";
        el.gyro3dHudStatusPill.classList.add("hidden");
      }
      if(el.gyro3dHudStatusInline){
        const hasContent = !!(statusText || pillTextRaw);
        el.gyro3dHudStatusInline.classList.toggle("hidden", !hasContent);
      }
      if(el.gyro3dHudStatusBar){
        el.gyro3dHudStatusBar.className = "status-bar gyro3d-expanded-statusbar";
        const online = !!(el.statusBar && el.statusBar.classList.contains("is-online"));
        el.gyro3dHudStatusBar.classList.add(online ? "is-online" : "is-offline");
      }
      if(el.gyro3dHudBatteryWrap){
        el.gyro3dHudBatteryWrap.className = "status-battery";
        const sourceBatteryWrap = el.batteryStatus ? el.batteryStatus.closest(".status-battery") : null;
        if(sourceBatteryWrap){
          if(sourceBatteryWrap.classList.contains("status-ok")) el.gyro3dHudBatteryWrap.classList.add("status-ok");
          else if(sourceBatteryWrap.classList.contains("status-warn")) el.gyro3dHudBatteryWrap.classList.add("status-warn");
          else if(sourceBatteryWrap.classList.contains("status-bad")) el.gyro3dHudBatteryWrap.classList.add("status-bad");
        }
      }
      if(el.gyro3dHudBatteryFill){
        let fillWidth = "";
        if(el.batteryFill && el.batteryFill.style && el.batteryFill.style.width){
          fillWidth = el.batteryFill.style.width.trim();
        }
        if(!fillWidth) fillWidth = "45%";
        el.gyro3dHudBatteryFill.style.width = fillWidth;
      }
    }
    function updateConnectionUI(connected){

      if(connected || sampleCounter === 0) hideDisconnectOverlay();
      else showDisconnectOverlay();
      syncCountdownInlineStatus();
      updateInspectionAccess();
      updateMotorInfoPanel();
      syncHeaderStatus();
      syncMobileBoardHeader();
      
      setButtonsFromState(currentSt, lockoutLatched, sequenceActive);
      syncWelcomeConnectScreen(connected);
    }

    function updateWifiInfoUI(info){
      if(!el.wifiMode && !el.wifiSsid) return;
      if(!info){
        if(el.wifiMode) el.wifiMode.textContent = "-";
        if(el.wifiSsid) el.wifiSsid.textContent = "-";
        if(el.wifiChannel) el.wifiChannel.textContent = "-";
        if(el.wifiBandwidth) el.wifiBandwidth.textContent = "-";
        if(el.wifiTxPower) el.wifiTxPower.textContent = "-";
        if(el.wifiIp) el.wifiIp.textContent = "-";
        if(el.wifiStaCount) el.wifiStaCount.textContent = "-";
        if(el.wifiRssi) el.wifiRssi.textContent = "-";
        return;
      }
      const mode = info.mode || "-";
      const apSsid = info.ap_ssid || "";
      const staSsid = info.sta_ssid || "";
      const ssidLabel = (staSsid && staSsid.length) ? staSsid : apSsid;
      const channel = (info.channel != null) ? String(info.channel) : "-";
      const bandwidth = info.bandwidth || "-";
      const txDbm = (info.tx_dbm != null && isFinite(Number(info.tx_dbm))) ? Number(info.tx_dbm).toFixed(1) + " dBm" : "-";
      const apIp = info.ap_ip || "";
      const staIp = info.sta_ip || "";
      const ipLabel = (staIp && staIp !== "0.0.0.0") ? staIp : apIp;
      const staCount = (info.sta_count != null) ? String(info.sta_count) : "-";
      const rssiVal = Number(info.rssi);
      const rssiLabel = (isFinite(rssiVal) && rssiVal > -100) ? (rssiVal + " dBm") : "-";

      if(el.wifiMode) el.wifiMode.textContent = mode;
      if(el.wifiSsid) el.wifiSsid.textContent = ssidLabel || "-";
      if(el.wifiChannel) el.wifiChannel.textContent = channel;
      if(el.wifiBandwidth) el.wifiBandwidth.textContent = bandwidth;
      if(el.wifiTxPower) el.wifiTxPower.textContent = txDbm;
      if(el.wifiIp) el.wifiIp.textContent = ipLabel || "-";
      if(el.wifiStaCount) el.wifiStaCount.textContent = staCount;
      if(el.wifiRssi) el.wifiRssi.textContent = rssiLabel;
    }
    function clampServoAngle(value){
      let deg = Number(value);
      if(!isFinite(deg)) deg = SERVO_DEFAULT_DEG;
      if(deg < SERVO_MIN_DEG) deg = SERVO_MIN_DEG;
      if(deg > SERVO_MAX_DEG) deg = SERVO_MAX_DEG;
      return Math.round(deg);
    }
    function setServoUiAngle(channel, angleDeg){
      const row = servoUiMap[channel];
      if(!row) return;
      const deg = clampServoAngle(angleDeg);
      if(row.range) row.range.value = String(deg);
      if(row.value) row.value.textContent = deg + "°";
      if(row.currentAngle) row.currentAngle.textContent = deg + "°";
    }
    function setServoUiPin(channel, pin){
      const row = servoUiMap[channel];
      if(!row || !row.pin) return;
      if(pin == null || !isFinite(Number(pin))) row.pin.textContent = "-";
      else row.pin.textContent = String(Math.round(Number(pin)));
    }
    function updateServoInfoUI(info){
      if(!info || !Array.isArray(info.channels)) return;
      for(const item of info.channels){
        const hwCh = Number(item && (item.id != null ? item.id : item.ch));
        if(!isFinite(hwCh) || SERVO_CHANNELS.indexOf(hwCh) < 0) continue;
        const uiCh = mapServoHwToUiChannel(hwCh);
        setServoUiPin(uiCh, item.pin);
        setServoUiAngle(uiCh, item.angle);
      }
    }
    async function fetchServoInfo(){
      if(simEnabled) return;
      if(isLocalPreviewHost()) return;
      // The ground station's endpoint describes its own PWM state, not the
      // selected remote vehicle. Do not overwrite remote-control values.
      if(typeof isFlashLinkGroundUi === "function" && isFlashLinkGroundUi()) return;
      const isServoModalVisible = isServoControlVisible();
      if(!servoInfo || isServoModalVisible){
      try{
        const info = await fetchJsonTimeout("/servo", 700);
        servoInfo = info;
        servoInfoLastMs = Date.now();
        servoInfoWarned = false;
        updateServoInfoUI(info);
      }catch(e){
        if(!servoInfo || (Date.now() - servoInfoLastMs) > 5000){
          updateServoInfoUI(null);
          if(!servoInfoWarned){
            servoInfoWarned = true;
            showToast("서보 정보를 받지 못했습니다\n보드 연결과 펌웨어를 확인하세요.", "warn", {
              key:"servo-api-offline",
              duration:2800
            });
          }
        }
      }
      }
    }
    async function sendServoCommand(channel, deg){
      const uiCh = Math.max(1, Math.min(SERVO_CHANNELS.length, Math.round(Number(channel) || 1)));
      const hwCh = mapServoUiToHwChannel(uiCh);
      const path = hardwareControlPath("/servo?ch=" + hwCh + "&deg=" + deg);
      if(simEnabled){
        // Keep simulator behavior tied to UI channel labels.
        handleSimCommand({ http:"/servo?ch=" + uiCh + "&deg=" + deg, ser:"SERVO " + uiCh + " " + deg });
        return { ok:true, reason:"SIM" };
      }
      if(refuseCommand(path)) return { ok:false, reason:"NOT_ALLOWED_NOW" };

      const serialMode = !!serialEnabled;
      const canSerial = !!(serialMode && serialConnected && serialTxEnabled);
      let serialReason = "";
      if(canSerial){
        try{
          const ackPattern = new RegExp("^PWM" + String(hwCh) + "\\s*=\\s*(-?\\d+)$", "i");
          const servoAckPattern = new RegExp("^SERVO\\s+ch\\s*=\\s*" + String(hwCh) + "\\s+deg\\s*=\\s*(-?\\d+)", "i");
          const sendOneSerialServo = async (lineToSend)=>{
            const reply = await requestSerialReply(lineToSend, matchSerialAck((message)=>{
              const msg = message.trim();
              if(ackPattern.test(msg)) return true;
              if(servoAckPattern.test(msg)) return true;
              return /^FLASH_LINK_COMMAND_QUEUED\b/i.test(msg) && /\bcode=23\b/i.test(msg);
            }), SERVO_SERIAL_REPLY_TIMEOUT_MS);
            if(!reply.ok){
              return { ok:false, reason:reply.message || "SERIAL_NO_REPLY" };
            }
            const msg = String(reply.message || "").trim();
            const m = msg.match(ackPattern) || msg.match(servoAckPattern);
            const appliedDeg = m ? clampServoAngle(Number(m[1])) : deg;
            return { ok:true, reason:"SERIAL_ACK", appliedDeg };
          };

          // 1차: REST 형태(/servo?...), 2차: 레거시(SERVO ch deg) 폴백
          let serialResult = await sendOneSerialServo(path);
          // Never fall back to the unaddressed legacy command for a remote
          // stage: it could move the wrong vehicle's servo.
          if(!serialResult.ok && path.indexOf("node=") < 0){
            serialResult = await sendOneSerialServo("SERVO " + hwCh + " " + deg);
          }
          if(serialResult.ok){
            return { ok:true, reason:serialResult.reason || "SERIAL_ACK", appliedDeg:serialResult.appliedDeg };
          }
          serialReason = serialResult.reason || "SERIAL_NO_REPLY";
        }catch(e){
          serialReason = (e && e.message) ? e.message : "SERIAL_ERROR";
        }
      }else if(serialMode && !serialConnected){
        serialReason = "SERIAL_DISCONNECTED";
      }else if(serialMode && serialConnected && !serialTxEnabled){
        serialReason = "SERIAL_TX_DISABLED";
      }

      const result = await sendBoardActionHttp(path);
      if(result.error) reportSilentException("servo-http", result.error, "COMMAND_UNDELIVERED");
      if(!result.ok && serialReason){
        return { ok:false, reason:serialReason + " / " + result.reason };
      }
      return { ok:result.ok, reason:result.reason };
    }
    function scheduleServoAutoApply(channel, delayMs){
      const row = servoUiMap[channel];
      if(!row) return;
      if(row.autoTimer){
        clearTimeout(row.autoTimer);
        row.autoTimer = null;
      }
      row.autoTimer = setTimeout(()=>{
        row.autoTimer = null;
        applyServoAngle(channel, { showFeedback:false, logIt:false });
      }, Math.max(0, Number(delayMs) || 0));
    }
    async function applyServoAngle(channel, options){
      const row = servoUiMap[channel];
      if(!row || !row.range) return;
      const opts = options || {};
      const showFeedback = (opts.showFeedback !== false);
      const logIt = (opts.logIt !== false);
      const force = !!opts.force;
      if(row.autoTimer){
        clearTimeout(row.autoTimer);
        row.autoTimer = null;
      }
      const deg = clampServoAngle(row.range.value);
      setServoUiAngle(channel, deg);
      if(!force && row.lastAppliedDeg === deg) return;
      const result = await sendServoCommand(channel, deg);
      if(!result.ok){
        if(showFeedback && !wasRefusalExplained(result)){
          const reason = String(result.reason || "UNKNOWN");
          showToast("서보 CH" + channel + "을 움직이지 못했습니다\n" + noticeReason(reason), "error", {
            key:"servo-set-fail-" + channel,
            duration:3200
          });
        }
        return;
      }
      const appliedDeg = clampServoAngle(result.appliedDeg != null ? result.appliedDeg : deg);
      row.lastAppliedDeg = appliedDeg;
      setServoUiAngle(channel, appliedDeg);
      if(logIt){
        const stage = hardwareControlTargetNode() || Number(uiSettings && uiSettings.flashLinkNodeId) || 1;
        addLogLine("STAGE " + stage + " PWM" + channel + " servo -> " + appliedDeg + "°", "SERVO");
      }
      if(showFeedback){
        const stage = hardwareControlTargetNode() || Number(uiSettings && uiSettings.flashLinkNodeId) || 1;
        showToast(stage + "단 서보 CH" + channel + "을 " + appliedDeg + "°로 움직였습니다", "info", {
          key:"servo-set-" + channel,
          duration:1800
        });
      }
      fetchServoInfo();
    }
    function removeLegacyLuceText(){
      const needles = [
        "Luce in ALTIS",
        "ALTIS 안의 빛",
        "작은 점화 하나가",
        "우주로 향하는 길이 됩니다"
      ];
      const nodes = document.querySelectorAll("body *");
      nodes.forEach(node=>{
        if(!node || node.children.length) return;
        const text = String(node.textContent || "");
        if(!text) return;
        if(needles.some(k => text.indexOf(k) >= 0)){
          node.textContent = "";
        }
      });
    }

    function getSequenceProgressBlockReason(){
      const state = currentSt;
      const running = !!(
        sequenceActive ||
        isFirmwareSequenceRunningState(state) ||
        localTplusActive ||
        userWaitingLocal
      );
      if(running) return "";
      if(isReplayDataSourceActive) return "리플레이 모드에서는 진행 불가";
      if(!connOk && !simEnabled) return "수신기 미연결";
      if(lockoutLatched) return "제어 권한 제한";
      if(inspectionRunning) return "설비 점검이 진행 중입니다";
      if(!isControlUnlocked()) return "설비 점검 미완료";
      if(safetyModeEnabled) return "안전 모드 해제 필요";
      const launchGuard = getLaunchGuard();
      if(launchGuard.blocked) return launchGuard.reason;
      if(state !== 0) return "현재 시스템 상태에서는 시작 불가";
      return "";
    }

    function getSequenceConditionItems(){
      const storageGuard = getSequenceStorageGuard();
      const readiness = getLaunchReadiness();
      return [
        {name:"수신기 연결", ok:!!(connOk || simEnabled)},
        {name:"설비 점검", ok:!!isControlUnlocked()},
        {name:"안전 모드", ok:!safetyModeEnabled, okText:"해제", failText:"해제 필요"},
        {
          name:"에비오닉스 저장공간",
          ok:!storageGuard.blocked,
          okText:isFinite(storageGuard.pct) ? storageGuard.pct.toFixed(1) + "%" : "정상",
          failText:storageGuard.level === "unknown" ? "확인 불가" : "초기화 필요"
        },
        ...(isIgnitionChannelWrong() ? [{name:"보드의 점화 채널", ok:false, failText:"CH" + ARAEA_PYRO.ignition + " 아님"}] : []),
        ...(isSingleStageMission() ? [
          {name:"GPS 위치", ok:readiness.gpsOk, okText:"수신 중", failText:"수신 대기"},
          {name:"기압 센서", ok:readiness.baroOk, okText:readiness.baroKnown ? "정상" : "보드가 보내지 않음", failText:"이상"},
          {
            name:"배터리 전압",
            ok:readiness.batteryOk,
            okText:isFinite(readiness.volts) ? readiness.volts.toFixed(2) + " V" : "보드가 보내지 않음",
            failText:isFinite(readiness.volts) ? readiness.volts.toFixed(2) + " V · " + LAUNCH_LIMITS.batteryMinV.toFixed(1) + " V 이상 필요" : ""
          }
        ] : [])
      ];
    }

    function ensureSequenceInfoOverlay(){
      let overlay = document.getElementById("sequenceInfoOverlay");
      if(overlay) return overlay;
      overlay = document.createElement("div");
      overlay.id = "sequenceInfoOverlay";
      overlay.className = "mobile-chart-picker-overlay hidden";
      overlay.innerHTML =
        '<div class="mobile-chart-picker-dialog agent-help-dialog" role="dialog" aria-modal="true" aria-labelledby="sequenceInfoTitle">' +
          '<div class="mobile-chart-picker-head">' +
            '<div id="sequenceInfoTitle" class="mobile-chart-picker-title">시퀀스 진행 조건</div>' +
            '<button id="sequenceInfoCloseBtn" class="mobile-chart-picker-close" type="button" aria-label="닫기">×</button>' +
          '</div>' +
          '<div class="mobile-chart-picker-body">' +
            '<div id="sequenceInfoSummary" class="agent-help-summary"></div>' +
            '<div id="sequenceConditionList" class="sequence-condition-list"></div>' +
          '</div>' +
        '</div>';
      document.body.appendChild(overlay);
      const close = ()=>setOverlayVisible(overlay, false);
      const closeBtn = overlay.querySelector("#sequenceInfoCloseBtn");
      if(closeBtn) closeBtn.addEventListener("click", close);
      bindBackdropClose(overlay, close);
      return overlay;
    }

    function showSequenceInfoOverlay(){
      const overlay = ensureSequenceInfoOverlay();
      const blockReason = getSequenceProgressBlockReason();
      const summary = overlay.querySelector("#sequenceInfoSummary");
      const list = overlay.querySelector("#sequenceConditionList");
      if(summary){
        summary.classList.toggle("is-ok", !blockReason);
        summary.textContent = blockReason
          ? "진행 불가 · " + blockReason
          : "모든 조건이 충족되어 시퀀스를 진행할 수 있습니다.";
      }
      if(list){
        list.innerHTML = getSequenceConditionItems().map((item)=>{
          const value = item.ok
            ? (item.okText || "완료")
            : (item.failText || "확인 필요");
          return '<div class="sequence-condition-row' + (item.ok ? ' is-ok' : '') + '">' +
            '<span class="sequence-condition-dot" aria-hidden="true"></span>' +
            '<span class="sequence-condition-name">' + item.name + '</span>' +
            '<span class="sequence-condition-value">' + value + '</span>' +
          '</div>';
        }).join("");
      }
      setOverlayVisible(overlay, true);
    }

    function syncMobileSequenceStatus(){
      if(!el.mobileSequenceStatusText && !el.mobileSequenceStatusPill) return;
      const blockReason = getSequenceProgressBlockReason();
      const statusText = blockReason ||
        el.statusText?.textContent?.trim() ||
        "시스템 준비 완료";
      const pillText = blockReason
        ? "진행 불가"
        : (el.statusPill?.textContent?.trim() || "READY");
      const pillClass = blockReason
        ? "status-lock"
        : (el.statusPill?.className || "status-ready");
      if(el.mobileSequenceStatusText) el.mobileSequenceStatusText.textContent = statusText;
      if(el.mobileSequenceStatusPill){
        el.mobileSequenceStatusPill.className = ("mobile-sequence-status-pill " + pillClass)
          .replace(/\bhidden\b/g, "")
          .replace(/\s+/g, " ")
          .trim();
        el.mobileSequenceStatusPill.textContent = pillText;
      }
      syncSequenceStorageGuardUi();
    }

    function getMobileBoardDisplayName(){
      const value = el.hwBoardName?.textContent?.trim();
      return (value && value !== "-") ? value : "N/A";
    }

    function setMobileBoardPanelOpen(open){
      if(!el.mobileBoardHeader) return;
      el.mobileBoardHeader.classList.toggle("is-open", !!open);
      if(el.mobileBoardPanel) el.mobileBoardPanel.setAttribute("aria-hidden", open ? "false" : "true");
      if(el.mobileBoardSelectBtn) el.mobileBoardSelectBtn.setAttribute("aria-expanded", open ? "true" : "false");
      if(!open && el.mobileBoardConnectSection){
        el.mobileBoardConnectSection.classList.remove("is-open");
        el.mobileBoardConnectSection.classList.remove("is-info-open");
        if(el.mobileBoardAddBtn) el.mobileBoardAddBtn.setAttribute("aria-expanded", "false");
        
      }
    }

    function getMobileBoardHzText(){
      const hz = Number((rxHzWindow > 0 && isFinite(rxHzWindow)) ? rxHzWindow : sampleRateHzWindow);
      if(!(hz > 0 && isFinite(hz))) return "--hz";
      return String(Math.round(hz)).padStart(2, "0") + "hz";
    }

    function isFlashLinkGroundUi(){
      return isFlashLinkTransportActive() && flashLinkUiRole === "ground";
    }

    function getFlashLinkGroundStatusText(){
      if(simEnabled) return null;
      if(!isFlashLinkGroundUi()) return null;
      const hzText = Math.round(flashLinkUiRxHz) + " Hz";
      return "LINK (avionics) · " + hzText;
    }

    function setMetricPlaceholder(node, unit){
      if(!node) return;
      updateNumValue(node, "--", unit);
      const metric = node.closest ? node.closest(".status-metric") : null;
      if(metric){
        metric.classList.remove("is-alert", "loadcell-blink");
      }
    }

    function applyFlashLinkGroundWaitingUi(force){
      if(!force && flashLinkGroundBlanked) return;
      flashLinkGroundBlanked = true;
      clearBoardReadings();
      resetSequenceState();
      // A transient relay or serial outage must not erase the recorded flight
      // path. The retained state is continued when telemetry reconnects; only
      // an explicit mission, replay or simulation reset clears the trajectory.

      setMetricPlaceholder(el.thrust, isFlightModeUi() ? "m" : ((uiSettings && uiSettings.thrustUnit) || "kgf"));
      setMetricPlaceholder(el.pressure, isFlightModeUi() ? "G" : "MPa");

      if(el.loadcellLiveValue) el.loadcellLiveValue.textContent = "--";
      if(el.batteryStatus) el.batteryStatus.textContent = "N/A";
      if(el.chipTempStatus) el.chipTempStatus.textContent = "N/A";
      if(el.perfStatus) el.perfStatus.textContent = "N/A";
      if(el.mobilePreviewChipTemp) el.mobilePreviewChipTemp.textContent = "N/A";
      if(el.mobilePreviewPerf) el.mobilePreviewPerf.textContent = "N/A";

      if(el.commStatus) el.commStatus.innerHTML = '<span class="num">AVIONICS N/A</span>';
      if(el.motorDelay) el.motorDelay.innerHTML = '<span class="num">--</span><span class="unit">S</span>';
      if(el.motorBurn) el.motorBurn.innerHTML = '<span class="num">--</span><span class="unit">S</span>';
      if(el.quickMetricDelay) updateNumValue(el.quickMetricDelay, "--", "S");
      if(el.quickMetricPyro) updateNumValue(el.quickMetricPyro, "--");
      if(el.quickSw) updateNumValue(el.quickSw, "--");
      if(el.quickRelay1) updateNumValue(el.quickRelay1, "--");
      if(el.quickRelay2) updateNumValue(el.quickRelay2, "--");
      if(el.quickHxHz) updateNumValue(el.quickHxHz, "--");
      if(el.quickNullValue) updateNumValue(el.quickNullValue, "--");

      if(el.thrustGauge) el.thrustGauge.style.setProperty("--gauge-pct", "0%");
      if(el.pressureGauge) el.pressureGauge.style.setProperty("--gauge-pct", "0%");
      if(el.statusPill){
        el.statusPill.className = "status-disc";
        el.statusPill.textContent = "진행 불가";
      }
      
      if(el.statusText) el.statusText.textContent = "에비오닉스 미연결";
      if(el.countdown) el.countdown.textContent = "T- --:--:--";
      if(el.countdownMobile) el.countdownMobile.textContent = "T- --:--:--";
      
      syncMobileSequenceTime();
      
      setButtonsFromState(currentSt, lockoutLatched, sequenceActive);
      updateControlAccessUI(currentSt);
      syncMobilePreviewConnectionState();
    }

    function clearFlashLinkGroundWaitingUi(){
      flashLinkGroundBlanked = false;
    }

    function isDeviceUiOnline(){
      if(simEnabled) return true;
      const transportOnline = !!(wsConnected || serialConnected || connOk || simEnabled);
      if(isFlashLinkGroundUi()){
        return transportOnline && flashLinkUiLinked && flashLinkUiRemoteValid;
      }
      return transportOnline;
    }

    function syncMobilePreviewConnectionState(){
      let changed = true;
      try{
        const online = isDeviceUiOnline();
        changed = lastMobilePreviewOnline !== online;
        lastMobilePreviewOnline = online;
        document.documentElement.classList.toggle("mobile-preview-offline", !online);
        document.documentElement.classList.toggle("board-connected", online);
        if(!online && changed && !simEnabled && !isReplayDataSourceActive){
          scheduleOfflineGyroDefaultPreview();
        }
      }catch(_e){}
      // Several status updates of one sample come through here; its charts bring the preview along.
      if(changed || !sampleRenderPass) renderMobileChartPreview();
    }

    function syncMobileBoardHeader(){
      if(!el.mobileBoardHeader) return;
      const name = getMobileBoardDisplayName();
      const online = isDeviceUiOnline();
      const flashLinkStatusText = getFlashLinkGroundStatusText();
      const statusText = flashLinkStatusText ||
        (online
          ? ("온라인 · " + dataOriginLabel(currentDataOrigin) + " · " + getMobileBoardHzText())
          : "수신기 오프라인 · -- hz");
      if(el.mobileBoardName) el.mobileBoardName.textContent = name;
      if(el.mobileBoardPanelName) el.mobileBoardPanelName.textContent = name;
      if(el.mobileBoardStatus) el.mobileBoardStatus.textContent = statusText;
      if(el.mobileBoardPanelStatus) el.mobileBoardPanelStatus.textContent = statusText;
      if(el.mobileBoardConnectLabel) el.mobileBoardConnectLabel.textContent = online ? "연결 해제" : "기기 연결";
      if(el.mobileBoardConnectSummary) el.mobileBoardConnectSummary.textContent = (online ? "연결됨 · 현재: " : "연결 준비 · 현재: ") + statusText;
      if(el.mobileBoardAddBtn){
        el.mobileBoardAddBtn.classList.toggle("is-disconnect", online);
        el.mobileBoardAddBtn.setAttribute("aria-label", online ? "연결 해제" : "기기 연결");
      }
      if(el.mobileBoardConnectIcon){
        el.mobileBoardConnectIcon.innerHTML = online
          ? '<path d="M18.8 12.3l1.7-1.7a5 5 0 0 0-.1-7.1 5 5 0 0 0-7.1-.1l-1.7 1.7"></path><path d="M5.2 11.7l-1.7 1.7a5 5 0 0 0 .1 7.1 5 5 0 0 0 7.1.1l1.7-1.7"></path><path d="M8 2v3"></path><path d="M2 8h3"></path><path d="M16 19v3"></path><path d="M19 16h3"></path>'
          : '<path d="M12 5v14"></path><path d="M5 12h14"></path>';
      }
      el.mobileBoardHeader.classList.toggle("is-offline", !online);
      if(el.mobileBoardRow) el.mobileBoardRow.classList.toggle("is-offline", !online);
      if(online && !isFlashLinkGroundUi() && el.mobileBoardConnectSection && el.mobileBoardConnectSection.classList.contains("is-open")){
        el.mobileBoardConnectSection.classList.remove("is-open");
        if(el.mobileBoardAddBtn) el.mobileBoardAddBtn.setAttribute("aria-expanded", "false");
      }
      syncDataStorageActionButtons();
      syncMobilePreviewConnectionState();
    }

    function syncMobileBoardHeaderScrollState(){
      if(!el.mobileBoardHeader) return;
      const scrollTop = Math.max(
        0,
        Number(window.scrollY || 0),
        Number((document.scrollingElement && document.scrollingElement.scrollTop) || 0),
        Number((document.documentElement && document.documentElement.scrollTop) || 0),
        Number((document.body && document.body.scrollTop) || 0)
      );
      const active = document.body.classList.contains("mobile-board-header-active") && scrollTop > 12;
      el.mobileBoardHeader.classList.toggle("is-scrolled", active);
    }

    function initMobileBoardHeader(){
      if(!el.mobileBoardHeader) return;
      const togglePanel = ()=>setMobileBoardPanelOpen(!el.mobileBoardHeader.classList.contains("is-open"));
      if(el.mobileBoardSelectBtn) el.mobileBoardSelectBtn.addEventListener("click", togglePanel);
      
      if(el.mobileBoardRow) el.mobileBoardRow.addEventListener("click", ()=>setMobileBoardPanelOpen(false));
      const openConnect = async ()=>{
        if(isDeviceUiOnline()){
          await disconnectCurrentConnection();
          setMobileBoardPanelOpen(false);
          return;
        }
        if(el.mobileBoardConnectSection){
          setMobileBoardPanelOpen(true);
          const open = !el.mobileBoardConnectSection.classList.contains("is-open");
          el.mobileBoardConnectSection.classList.toggle("is-open", open);
          if(!open) el.mobileBoardConnectSection.classList.remove("is-info-open");
          if(el.mobileBoardAddBtn) el.mobileBoardAddBtn.setAttribute("aria-expanded", open ? "true" : "false");
          
          return;
        }
        handleConnectAction();
      };
      
      if(el.mobileBoardAddBtn) el.mobileBoardAddBtn.addEventListener("click", openConnect);
      if(el.mobileConnectMethodUsbBtn){
        el.mobileConnectMethodUsbBtn.addEventListener("click", ()=>{
          setMobileBoardPanelOpen(false);
          startConnectMethod("serial");
        });
      }
      if(el.mobileConnectMethodSimBtn){
        el.mobileConnectMethodSimBtn.addEventListener("click", ()=>{
          setMobileBoardPanelOpen(false);
          startWelcomeSimulation();
        });
      }
      
      if(el.mobileBoardSearchInput && el.mobileBoardRow){
        el.mobileBoardSearchInput.addEventListener("input", ()=>{
          const query = el.mobileBoardSearchInput.value.trim().toLowerCase();
          const name = getMobileBoardDisplayName().toLowerCase();
          el.mobileBoardRow.classList.toggle("hidden", !!query && !name.includes(query));
        });
      }
      if(!el.mobileBoardHeader._scrollStateBound){
        let scrollStateRaf = 0;
        const scheduleScrollState = ()=>{
          if(scrollStateRaf) return;
          scrollStateRaf = requestAnimationFrame(()=>{
            scrollStateRaf = 0;
            syncMobileBoardHeaderScrollState();
          });
        };
        window.addEventListener("scroll", scheduleScrollState, {passive:true});
        window.addEventListener("resize", scheduleScrollState, {passive:true});
        el.mobileBoardHeader._scrollStateBound = true;
      }
      syncMobileBoardHeaderScrollState();
    }

    function syncMobilePreviewDots(){
      if(!el.mobilePreviewCarousel || !el.mobilePreviewDots || !el.mobilePreviewDots.length) return;
      const width = Math.max(1, el.mobilePreviewCarousel.clientWidth || 1);
      const index = Math.max(0, Math.min(el.mobilePreviewDots.length - 1, Math.round(el.mobilePreviewCarousel.scrollLeft / width)));
      el.mobilePreviewDots.forEach((dot, dotIndex)=>{
        dot.classList.toggle("is-active", dotIndex === index);
      });
      if(index === 1){
        syncMobileMapPreviewMount();
        scheduleStatusMapRefresh();
      }
    }

    function scrollMobilePreviewTo(index){
      if(!el.mobilePreviewCarousel || !el.mobilePreviewDots || !el.mobilePreviewDots.length) return false;
      const maxIndex = el.mobilePreviewDots.length - 1;
      const nextIndex = Math.max(0, Math.min(maxIndex, Math.round(Number(index) || 0)));
      const width = Math.max(1, el.mobilePreviewCarousel.clientWidth || 1);
      syncMobileMapPreviewMount();
      if(typeof el.mobilePreviewCarousel.scrollTo === "function"){
        el.mobilePreviewCarousel.scrollTo({left:width * nextIndex, behavior:"smooth"});
      }else{
        el.mobilePreviewCarousel.scrollLeft = width * nextIndex;
      }
      syncMobilePreviewDots();
      if(nextIndex === 1) scheduleStatusMapRefresh();
      return true;
    }

    function initMobilePreviewCarousel(){
      if(!el.mobilePreviewCarousel) return;
      syncMobileMapPreviewMount();
      el.mobilePreviewCarousel.addEventListener("scroll", ()=>{
        if(el.mobilePreviewCarousel._dotRaf) return;
        el.mobilePreviewCarousel._dotRaf = requestAnimationFrame(()=>{
          el.mobilePreviewCarousel._dotRaf = 0;
          syncMobilePreviewDots();
        });
      }, {passive:true});
      syncMobilePreviewDots();
    }
    function syncHeaderStatus(){
      syncMobileSequenceStatus();
      syncMobileBoardHeader();

    }

    function addLogLine(message, tag){
      if(!el.logView) return;
      const now = new Date();
      const timeStr = now.toLocaleTimeString();
      const timeIso = now.toISOString();
      const prefix = tag ? "[" + tag + "] " : "";
      const lineText = prefix + "[" + timeStr + "] " + message;

      logLines.push(lineText);
      eventLog.push({ time: timeIso, tag: tag || "", message: message });

      trimArrayToMax(eventLog, EVENT_LOG_MAX, LOG_TRIM_CHUNK);

      const div = document.createElement("div");
      div.className = "log-line";
      div.innerHTML = '<span class="log-prefix">$</span> ' + lineText.replace(/</g,"&lt;").replace(/>/g,"&gt;");
      el.logView.appendChild(div);

      while(el.logView.childNodes.length > MAX_VISIBLE_LOG){
        el.logView.removeChild(el.logView.firstChild);
      }
      trimArrayToMax(logLines, MAX_VISIBLE_LOG, LOG_TRIM_CHUNK);
      el.logView.scrollTop = el.logView.scrollHeight;

    }

    function normalizeToastType(type){
      const raw = String(type || "info").toLowerCase();
      if(raw === "notice") return "info";
      if(raw === "warning") return "warn";
      if(raw === "critical") return "error";
      return raw;
    }

    function alarmHistoryIsOpen(){
      return !!(el.alarmHistoryPanel && !el.alarmHistoryPanel.classList.contains("hidden"));
    }

    function syncAlarmControlButtons(){
      syncAraeaSimulationAction();
      if(!el.alarmControlButtons || !el.alarmControlButtons.length) return;
      el.alarmControlButtons.forEach((button)=>{
        const action = String(button.dataset.controlCenterAction || "").toLowerCase();
        let active = document.body.dataset.activeView === action;
        if(action === "more") active = !!(el.alarmControlMorePanel && !el.alarmControlMorePanel.classList.contains("hidden"));
        if(action === "settings"){
          active = !!(el.settingsOverlay && !el.settingsOverlay.classList.contains("hidden"));
        }
        button.classList.toggle("is-active", active);
      });
      if(el.alarmControlProxyButtons && el.alarmControlProxyButtons.length){
        el.alarmControlProxyButtons.forEach((button)=>{
          const source = document.getElementById(String(button.dataset.controlCenterProxy || ""));
          const disabled = !source || !!source.disabled || source.getAttribute("aria-disabled") === "true";
          const active = !!(source && (
            source.classList.contains("is-on") ||
            source.classList.contains("is-running") ||
            source.classList.contains("is-recording") ||
            source.getAttribute("aria-pressed") === "true"
          ));
          button.disabled = disabled;
          button.classList.toggle("is-active", active);
          if("rowToggle" in button.dataset) button.setAttribute("aria-pressed", String(active));
        });
      }
    }

    function setAlarmControlMoreOpen(open){
      if(!el.alarmControlMorePanel) return;
      // The desktop drawer lists every control; only the compact panel folds them.
      const next = !!open || isDesktopLayout();
      el.alarmControlMorePanel.classList.toggle("hidden", !next);
      el.alarmControlMorePanel.setAttribute("aria-hidden", next ? "false" : "true");
      const trigger = el.controlCenterPanel && el.controlCenterPanel.querySelector('[data-control-center-action="more"]');
      if(trigger) trigger.setAttribute("aria-expanded", next ? "true" : "false");
      syncAlarmControlButtons();
    }

    function formatAlarmHistoryTime(timestamp){
      const date = new Date(Number(timestamp) || Date.now());
      return date.toLocaleTimeString([], {hour:"2-digit", minute:"2-digit", second:"2-digit"});
    }

    function renderAlarmHistory(){
      if(!el.alarmHistoryList) return;
      if(el.alarmHistoryCount) el.alarmHistoryCount.textContent = String(alarmHistory.length);
      if(el.alarmHistoryClear) el.alarmHistoryClear.disabled = !alarmHistory.length;
      [el.alarmHistoryToggle, el.cameraNotificationsBtn, el.daqNotificationsBtn].forEach(button=>{
        if(button) button.classList.toggle("has-unread", alarmHistoryUnreadCount > 0);
      });
      el.alarmHistoryList.replaceChildren();
      if(!alarmHistory.length){
        const empty = document.createElement("div");
        empty.className = "alarm-history-empty";
        empty.textContent = "지난 알림이 없습니다.";
        el.alarmHistoryList.appendChild(empty);
        return;
      }
      for(const entry of alarmHistory){
        const item = document.createElement("article");
        const tone = normalizeToastType(entry.type);
        item.className = "alarm-history-item tone-" + tone;
        item.appendChild(createNoticeIcon("alarm-history-icon", tone));

        const meta = document.createElement("div");
        meta.className = "alarm-history-item-meta";
        const title = document.createElement("strong");
        title.textContent = entry.title || "알림";
        const time = document.createElement("time");
        time.dateTime = new Date(entry.timestamp).toISOString();
        time.textContent = formatAlarmHistoryTime(entry.timestamp);
        meta.appendChild(title);
        meta.appendChild(time);

        item.appendChild(meta);
        if(entry.message){
          const message = document.createElement("p");
          message.textContent = entry.message;
          item.appendChild(message);
        }
        el.alarmHistoryList.appendChild(item);
      }
    }

    function recordAlarmHistory(message, type, title, key){
      const text = String(message || "").trim();
      if(!text && !title) return;
      const token = key ? String(key) : "";
      const now = Date.now();
      const existingIndex = token
        ? alarmHistory.findIndex((entry)=>entry.key === token)
        : -1;
      if(existingIndex >= 0){
        const existing = alarmHistory.splice(existingIndex, 1)[0];
        existing.message = text;
        existing.title = String(title || existing.title || "알림");
        existing.type = String(type || existing.type || "info");
        existing.timestamp = now;
        existing.count = (Number(existing.count) || 1) + 1;
        alarmHistory.unshift(existing);
      }else{
        alarmHistory.unshift({
          key: token,
          message: text,
          title: String(title || "알림"),
          type: String(type || "info"),
          timestamp: now,
          count: 1
        });
      }
      if(alarmHistory.length > ALARM_HISTORY_MAX){
        alarmHistory.length = ALARM_HISTORY_MAX;
      }
      if(!alarmHistoryIsOpen()) alarmHistoryUnreadCount++;
      renderAlarmHistory();
    }

    function controlCenterIsOpen(){
      return !!(el.controlCenterPanel && !el.controlCenterPanel.classList.contains("hidden"));
    }
    function setControlCenterOpen(open){
      if(!el.controlCenterPanel) return;
      const next = !!open;
      if(!next && !dismissAllControlCenterSurfaces()) return;
      if(next) setAlarmHistoryOpen(false);
      el.controlCenterPanel.classList.toggle("hidden", !next);
      el.controlCenterPanel.setAttribute("aria-hidden", next ? "false" : "true");
      [el.controlCenterToggle, el.cameraControlsBtn, el.daqControlCenterBtn].forEach(button=>{
        if(!button) return;
        button.classList.toggle("is-active", next);
        button.setAttribute("aria-expanded", String(next));
        button.setAttribute("aria-label", next ? "Close control" : "Open control");
      });
      if(next){
        setAlarmControlMoreOpen(false);
      }else{
        setAlarmControlMoreOpen(false);
        el.controlCenterPanel.querySelectorAll(".control-center-scene").forEach(scene=>{ scene.open = false; });
      }
    }
    function setAlarmHistoryOpen(open){
      if(!el.alarmHistoryPanel || !el.alarmHistoryToggle) return;
      const next = !!open;
      if(next){
        setControlCenterOpen(false);
        if(controlCenterIsOpen()) return;
      }
      el.alarmHistoryPanel.classList.toggle("hidden", !next);
      el.alarmHistoryPanel.setAttribute("aria-hidden", next ? "false" : "true");
      [el.alarmHistoryToggle, el.cameraNotificationsBtn, el.daqNotificationsBtn].forEach(button=>{
        if(!button) return;
        button.classList.toggle("is-open", next);
        button.setAttribute("aria-expanded", String(next));
        button.setAttribute("aria-label", next ? "Close notifications" : "Open notifications");
      });
      if(next){
        alarmHistoryUnreadCount = 0;
        renderAlarmHistory();
        if(document.documentElement.classList.contains("mode-daq")) syncDaqControlCenterLog();
      }
    }

    function addDebugLog(message){
      addLogLine(String(message || ""), "DBG");
    }

    function getAlarmRuntime(code){
      const key = String(code || "");
      if(!alarmState[key]){
        alarmState[key] = {
          active: false,
          lastNotifyMs: 0,
          lastClearMs: 0
        };
      }
      return alarmState[key];
    }

    function alarmLevelToToastType(level){
      if(level === ALERT_LEVEL.CRITICAL) return "critical";
      if(level === ALERT_LEVEL.WARNING) return "warning";
      if(level === ALERT_LEVEL.NOTICE) return "notice";
      return "info";
    }

    function alarmLogTag(level){
      if(level === ALERT_LEVEL.CRITICAL) return "ALARM!";
      if(level === ALERT_LEVEL.WARNING) return "ALARM";
      if(level === ALERT_LEVEL.NOTICE) return "NOTICE";
      return "INFO";
    }

    function notifyAlarm(code, params, opts){
      const def = ALARM_DEFS[code];
      if(!def) return;
      const runtime = getAlarmRuntime(code);
      const now = Date.now();
      const rateLimitMs = (opts && opts.rateLimitMs != null)
        ? Math.max(0, Number(opts.rateLimitMs) || 0)
        : (def.rateLimitMs || 0);
      if(!(opts && opts.force) && rateLimitMs > 0 && (now - runtime.lastNotifyMs) < rateLimitMs){
        return;
      }

      const message = (opts && opts.message != null)
        ? String(opts.message)
        : (def.textKey ? t(def.textKey, params || {}) : String(code));

      runtime.lastNotifyMs = now;
      addLogLine("[ALARM][" + code + "] " + message.replace("\n", " · "), alarmLogTag(def.level));

      if(opts && opts.toast === false) return;

      showToast(message, alarmLevelToToastType(def.level), {
        key: "alarm-" + code,
        sticky: !!def.sticky,
        duration: (opts && opts.duration) ? opts.duration : (def.level === ALERT_LEVEL.CRITICAL ? 12000 : 7000)
      });
    }

    function setAlarmActive(code, active, params, opts){
      const def = ALARM_DEFS[code];
      if(!def) return;
      const runtime = getAlarmRuntime(code);
      const nextActive = !!active;

      if(nextActive){
        const firstRaise = !runtime.active;
        runtime.active = true;
        if(firstRaise){
          notifyAlarm(code, params, opts);
        }
        return;
      }

      if(!runtime.active) return;
      runtime.active = false;
      runtime.lastClearMs = Date.now();
      dismissToastByKey("alarm-" + code);

      if(def.clearKey){
        const clearMessage = t(def.clearKey, params || {});
        addLogLine("[ALARM CLEAR][" + code + "] " + clearMessage, "INFO");
      }
    }

    // Three from one source within five seconds raise an alarm.
    function reportSilentException(source, err, alarmCode){
      const src = String(source || "unknown");
      const now = Date.now();
      const msg = (err && err.message) ? err.message : String(err || "unknown");

      let stat = silentExceptionState[src];
      if(!stat){
        stat = {windowStartMs: now, count: 0, lastAlarmMs: 0};
        silentExceptionState[src] = stat;
      }

      if((now - stat.windowStartMs) > 5000){
        stat.windowStartMs = now;
        stat.count = 0;
      }
      stat.count += 1;

      addDebugLog("[" + src + "] " + msg);

      if(stat.count >= 3 && (now - stat.lastAlarmMs) >= 10000){
        stat.lastAlarmMs = now;
        notifyAlarm(alarmCode || "INTERNAL_EXCEPTION", {
          source: src,
          err: msg
        }, {force: true});
      }
    }

    function handleWsBackpressureSignal(counter){
      const next = Math.max(0, Number(counter) || 0);
      if(next < lastWsQueueDropCount){
        lastWsQueueDropCount = next;
        return;
      }
      if(next === lastWsQueueDropCount) return;

      const delta = next - lastWsQueueDropCount;
      lastWsQueueDropCount = next;
      notifyAlarm("WS_BACKPRESSURE", {total: next, delta});
    }

    // Alarms of ARAEA-I about its board, in the operation mode for flights.
    function isVehicleAlarmWatched(){
      return isSingleStageMission() && isFlightModeUi() && (connOk || serialConnected);
    }
    function hasBarometerFailed(nowMs){
      if(!isVehicleAlarmWatched() || !latestTelemetry || latestTelemetry.baro !== 0) baroFailedSinceMs = 0;
      else if(!baroFailedSinceMs) baroFailedSinceMs = nowMs;
      return baroFailedSinceMs > 0 && nowMs - baroFailedSinceMs >= BARO_ALARM_HOLD_MS;
    }
    // The vehicle waits for its launch or flies, and its board does not record. A forced mission is a test on the ground.
    function isFlightUnrecorded(){
      return isVehicleAlarmWatched() && isVehicleCommitted() && !virtualMissionActive && !flightRecord.landed &&
        flightDataLoggingKnown && !flightDataLoggingPending && !flightDataLoggingEnabled;
    }
    function evaluateRuntimeAlarms(nowMs){
      if(isReplayDataSourceActive || simEnabled){
        setAlarmActive("WS_DISCONNECTED", false);
        setAlarmActive("DATA_TIMEOUT", false);
        setAlarmActive("RX_HZ_DROP", false);
        setAlarmActive("BARO_FAILED", false);
        setAlarmActive("BOARD_RECORD_STOPPED", false);
        return;
      }

      const now = Number(nowMs || Date.now());
      const sinceOk = Math.max(0, now - (lastOkMs || 0));
      const wsDisconnected = !!(wsEverConnected && connOk && !wsConnected);
      const dataTimedOut = !!(sampleCounter > 0 && sinceOk >= DATA_TIMEOUT_ALARM_MS);
      const rate = getStreamRate(), rateWatched = isReceiveRateWatched();
      const hzDrop = !!(sampleCounter > 0 && rateWatched && rxHzWindow > 0 && rxHzWindow <= rate.warnHz);
      const hzRecovered = (rxHzWindow <= 0 || rxHzWindow >= rate.recoverHz || !rateWatched);

      setAlarmActive("WS_DISCONNECTED", wsDisconnected, {ms: sinceOk});
      setAlarmActive("DATA_TIMEOUT", dataTimedOut, {ms: sinceOk});

      if(hzDrop){
        setAlarmActive("RX_HZ_DROP", true, {target: rate.targetHz, hz: rxHzWindow});
      }else if(hzRecovered){
        setAlarmActive("RX_HZ_DROP", false, {target: rate.targetHz, hz: rxHzWindow});
      }

      setAlarmActive("BARO_FAILED", hasBarometerFailed(now), {advice:t(hasRocketLeftPad() ? "alarmBaroInFlight" : "alarmBaroOnPad")}, {force:true});
      setAlarmActive("BOARD_RECORD_STOPPED", isFlightUnrecorded(), {app:t(appRecordKeptAtMs ? "alarmAppStillRecords" : "alarmAppNotRecording")}, {force:true});
    }

    function telemetryBool(value){
      if(value == null) return null;
      if(value === true) return true;
      if(value === false) return false;
      const n = Number(value);
      if(isFinite(n)) return n !== 0;
      const s = String(value).trim().toLowerCase();
      if(s === "true" || s === "yes" || s === "on") return true;
      if(s === "false" || s === "no" || s === "off") return false;
      return null;
    }

    function updateGpsFixAlarm(data, isReplaySample){
      if(isReplaySample || simEnabled || isReplayDataSourceActive || !data) return;
      const fix = telemetryBool(data.gps_fix ?? data.gpsFix ?? data.fix ?? null);
      if(fix == null) return;

      if(gpsFixAlarmState === null){
        gpsFixAlarmState = fix;
        if(fix){
          notifyAlarm("GPS_FIX_RECOVERED", {}, {force:true, duration:4200});
        }
        return;
      }

      if(fix === gpsFixAlarmState) return;
      gpsFixAlarmState = fix;
      if(fix){
        setAlarmActive("GPS_FIX_LOST", false);
        notifyAlarm("GPS_FIX_RECOVERED", {}, {force:true, duration:4200});
      }else{
        setAlarmActive("GPS_FIX_LOST", true, {}, {force:true});
      }
    }

    function mapAbortReasonCode(code){
      if(code === 1) return "user";
      if(code === 2) return "igniter";
      if(code === 3) return "lockout";
      return null;
    }
    function getAbortReasonLabel(){
      if(lastAbortReason === "user") return t("abortReasonUser");
      if(lastAbortReason === "igniter") return t("abortReasonIgniter");
      if(lastAbortReason === "lockout") return t("abortReasonLockout");
      return t("abortReasonUnknown");
    }

    let audioCtx = null;
    function getAudioCtx(){
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if(!Ctx) return null;
      if(!audioCtx) audioCtx = new Ctx();
      if(audioCtx.state === "suspended"){
        audioCtx.resume().catch(()=>{});
      }
      return audioCtx;
    }

    function playTone(freq, durationMs, delayMs){
      const ctx = getAudioCtx();
      if(!ctx) return;
      const startAt = ctx.currentTime + (delayMs || 0) / 1000;
      const durSec = (durationMs || 0) / 1000;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, startAt);
      gain.gain.exponentialRampToValueAtTime(0.16, startAt + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + durSec);
      osc.connect(gain).connect(ctx.destination);
      osc.start(startAt);
      osc.stop(startAt + durSec + 0.05);
    }
    function playBeepPattern(pattern){
      let offset = 0;
      for(const tone of pattern){
        const freq = tone.freq || 440;
        const dur = tone.dur || 120;
        const gap = tone.gap || 0;
        playTone(freq, dur, offset);
        offset += dur + gap;
      }
    }

    function safetyLineSuffix(){
      return t("safetyLineSuffix");
    }

    function updateSerialPill(){
      const mode = getConnectTransportMode();
      const enabled = (mode === "serial");
      const ok = enabled && serialConnected;
      if(el.serialStatus && el.serialStatusText){
        el.serialStatus.classList.remove("ok","bad");
        if(mode === "wifi"){
          el.serialStatus.classList.add("ok");
          el.serialStatusText.textContent = t("modeWifi");
        }else if(ok){
          el.serialStatus.classList.add("ok");
          el.serialStatusText.textContent = t("serialConnected");
        }else{
          el.serialStatus.classList.add("bad");
          el.serialStatusText.textContent = t("serialDisconnected");
        }
      }
      
      updateMobileControlPills();
      syncWelcomeConnectScreen(connOk || serialConnected || wsConnected);
    }

    function isControlUnlocked(){
      return controlAuthority && inspectionState==="passed" && !lockoutLatched;
    }
    function isSequenceBusyForPanelModes(){
      return virtualMissionActive || sequenceActive || isFirmwareSequenceRunningState(currentSt) || localTplusActive || tplusUiActive;
    }
    function isTabletPanelModeBlocked(){
      return isTabletControlsLayout() && isSequenceBusyForPanelModes();
    }
    function showTabletPanelBlockedToast(mode){
      const label = mode === "launcher" ? "발사대" : "리플레이";
      showToast(label + "를 열 수 없습니다\n시퀀스가 끝난 뒤 다시 시도하세요.", "notice", {key:"tablet-panel-lock-" + mode});
    }
    function canOperateLauncher(){
      const relayOn = latestTelemetry && Number(latestTelemetry.rly) > 0; // any output, not only CH1
      const switchOn = latestTelemetry && latestTelemetry.sw === 1;
      return !(lockoutLatched || safetyModeEnabled || isReplayDataSourceActive || currentSt !== 0 || relayOn || switchOn);
    }

    function updateInspectionPill(){
      updateMobileControlPills();
    }

    function updateInspectionAccess(){
      syncMobileControlButtons();
    }

    function markInspectionSyncPending(passed){
      inspectionSyncPendingValue = passed ? 1 : 0;
      inspectionSyncPendingUntilMs = Date.now() + 1500;
    }

    function applyInspectionAuthorityFromTelemetry(rawValue){
      if(rawValue == null || inspectionRunning) return false;
      const num = Number(rawValue);
      if(!isFinite(num)) return false;
      const value = num !== 0 ? 1 : 0;
      const now = Date.now();
      if(inspectionSyncPendingValue != null){
        if(value === inspectionSyncPendingValue){
          inspectionSyncPendingValue = null;
          inspectionSyncPendingUntilMs = 0;
        }else if(now < inspectionSyncPendingUntilMs){
          return false;
        }else{
          inspectionSyncPendingValue = null;
          inspectionSyncPendingUntilMs = 0;
        }
      }
      const passed = value === 1;
      const nextState = passed ? "passed" : "failed";
      if(controlAuthority === passed && inspectionState === nextState) return false;
      controlAuthority = passed;
      inspectionState = nextState;
      if(passed) inspectionLastFailedKeys = [];
      updateInspectionPill();
      updateControlAccessUI(currentSt);
      return true;
    }

    function needsInspectionBeforeSequence(){
      return !(controlAuthority && inspectionState === "passed");
    }

    function syncMobileSequencePrimaryLabels(){
      const inspectionFirst = needsInspectionBeforeSequence();
      const label = inspectionFirst ? (t("controlInspectionLabel") || "설비 점검") : "시퀀스 시작";
      if(el.mobileSequenceStartLabel) el.mobileSequenceStartLabel.textContent = label;
      if(el.mobileSequenceStartBtn) el.mobileSequenceStartBtn.setAttribute("aria-label", label);
      if(el.mobileSequenceWideLabel) el.mobileSequenceWideLabel.textContent = label;
      if(el.mobileSequenceWideBtn) el.mobileSequenceWideBtn.setAttribute("aria-label", label);
    }

    function updateMobileSequenceCardButtons(st){
      const state = (st == null) ? currentSt : st;
      const running = !!(virtualMissionActive || sequenceActive || isFirmwareSequenceRunningState(state) || localTplusActive || userWaitingLocal);
      const launchGuard = getLaunchGuard();
      const startBlocked = !!(isReplayDataSourceActive || lockoutLatched || running || inspectionRunning || safetyModeEnabled || launchGuard.blocked);
      const pauseBlocked = !!(isReplayDataSourceActive || lockoutLatched || !(state === 1 || userWaitingLocal));
      const stopBlocked = !!(isReplayDataSourceActive || lockoutLatched || !running);
      const setBtn = (btn, blocked)=>{
        if(!btn) return;
        btn.disabled = !!blocked;
        btn.classList.toggle("disabled", !!blocked);
        btn.setAttribute("aria-disabled", blocked ? "true" : "false");
      };
      setBtn(el.mobileSequenceStartBtn, startBlocked);
      setBtn(el.mobileSequenceWideBtn, startBlocked);
      setBtn(el.mobileSequencePauseBtn, pauseBlocked);
      setBtn(el.mobileSequenceStopBtn, stopBlocked);
      syncMobileSequencePrimaryLabels();
      syncSequenceStorageGuardUi();
    }

    function updateControlAccessUI(st){
      const state = (st==null) ? currentSt : st;
      
      if(el.launcherOpenBtns && el.launcherOpenBtns.length){
        const blocked = !canOperateLauncher();
        el.launcherOpenBtns.forEach(btn=>{
          btn.classList.toggle("disabled", blocked);
          btn.setAttribute("aria-disabled", blocked ? "true" : "false");
        });
      }
      updateInspectionPill();
      updateMobileControlPills();
      syncMobileControlButtons();
      updateMobileSequenceStatusLabel(sequenceActive, state, lockoutLatched);
      updateMobileSequenceCardButtons(state);
      updateMissionStandbyButtonUi();
      updateMissionEditLockUI();
      updateDesktopNavAbortButton();
    }

    let gyroViewportExpandedAt = 0;
    let gyroViewportLastTapAt = 0;
    let gyroViewportLastTapX = 0;
    let gyroViewportLastTapY = 0;
    let launcherPanelActive = false;
    let missionPanelActive = false;
    let inspectionPanelActive = false;

    function restoreGyroViewportFromCameraPreview(){
      if(restoreFromPortal(cameraGyroPreviewPortalState, el.gyro3dViewport)){
        el.gyro3dViewport.classList.remove("is-camera-preview-mounted", "is-camera-gyro-plus-mounted");
      }
    }
    function normalizeCameraLayerDom(){
      if(!el.flightDashboardView) return;
      const layers = [
        el.cameraGyroPlusStage,
        el.webcamPanel,
        el.cameraControlMenuLayer,
        el.cameraHud
      ];
      layers.forEach((layer)=>{
        if(layer && layer.parentNode !== el.flightDashboardView) el.flightDashboardView.appendChild(layer);
      });
    }
    function activateCameraGyroPlusViewport(){
      if(!gyroSceneView.userAdjusted){
        gyroCameraState.panX = 0;
        gyroCameraState.panY = 0;
        gyroCameraState.panZ = 0;
        gyroCameraState.targetX = 0;
        gyroCameraState.targetY = GYRO_WORLD_ALTITUDE_BASE;
        gyroCameraState.targetZ = 0;
        gyroCameraState.distance = GYRO_TERRAIN_DEFAULT_CAMERA_DISTANCE;
        gyroCameraState.desiredDistance = GYRO_TERRAIN_DEFAULT_CAMERA_DISTANCE;
        gyroCameraState.manualZoomUntilMs = 0;
        gyroCameraState.yawDeg = GYRO_CAMERA_DEFAULT.yawDeg;
        gyroCameraState.pitchDeg = GYRO_CAMERA_DEFAULT.pitchDeg;
      }

      [0, 80, 240, 700].forEach((delay)=>{
        setTimeout(()=>{
          if(!document.body.classList.contains("camera-gyro-plus-layout")) return;
          resizeGyroGl();
          renderGyroGl(gyroPitchDeg, gyroYawDeg, gyroRollDeg);
        }, delay);
      });
    }
    function syncCameraGyroPreviewMount(){
      if(!el.gyro3dViewport || !el.cameraGyroPreviewMount) return;
      if(el.gyro3dViewport.classList.contains("is-welcome-preview-mounted")) return;
      if(isStatusMapViewportExpanded() && gyroViewportPortalState.mounted) return;
      normalizeCameraLayerDom();
      const gyroPlusLayout = document.body.classList.contains("camera-gyro-plus-layout");
      const cameraMount = gyroPlusLayout && el.cameraGyroPlusMount
        ? el.cameraGyroPlusMount
        : el.cameraGyroPreviewMount;
      const shouldMount = document.body.classList.contains("flight-dashboard-view-active") &&
        !gyroViewportPortalState.mounted &&
        !isGyroViewportExpanded();
      if(shouldMount){
        if(cameraGyroPreviewPortalState.mounted){
          const mountChanged = el.gyro3dViewport.parentNode !== cameraMount;
          const enteringGyroPlus = gyroPlusLayout &&
            !el.gyro3dViewport.classList.contains("is-camera-gyro-plus-mounted");
          if(mountChanged) cameraMount.appendChild(el.gyro3dViewport);
          el.gyro3dViewport.classList.toggle("is-camera-gyro-plus-mounted", gyroPlusLayout);
          if(gyroPlusLayout && (mountChanged || enteringGyroPlus)) activateCameraGyroPlusViewport();
          requestAnimationFrame(()=>{
            resizeGyroGl();
            renderGyroGl(gyroPitchDeg, gyroYawDeg, gyroRollDeg);
          });
          return;
        }
        restoreGyroViewportFromDesktopPreview();
        if(!moveToPortal(cameraGyroPreviewPortalState, el.gyro3dViewport, cameraMount)) return;
        el.gyro3dViewport.classList.add("is-camera-preview-mounted");
        el.gyro3dViewport.classList.toggle("is-camera-gyro-plus-mounted", gyroPlusLayout);
        if(!gyroSceneView.userAdjusted){
          gyroCameraState.targetX = 0;
          gyroCameraState.targetY = gyroPlusLayout
            ? GYRO_WORLD_ALTITUDE_BASE
            : GYRO_WORLD_ALTITUDE_BASE + 0.34 + GYRO_CAMERA_PREVIEW_TARGET_Y_OFFSET;
          gyroCameraState.targetZ = 0;
          gyroCameraState.distance = gyroPlusLayout ? GYRO_TERRAIN_DEFAULT_CAMERA_DISTANCE : GYRO_CAMERA_PREVIEW_DISTANCE;
          gyroCameraState.desiredDistance = gyroCameraState.distance;
        }
        if(gyroPlusLayout){
          activateCameraGyroPlusViewport();
        }
        requestAnimationFrame(()=>{
          resizeGyroGl();
          renderGyroGl(gyroPitchDeg, gyroYawDeg, gyroRollDeg);
        });
        return;
      }
      restoreGyroViewportFromCameraPreview();
    }
    function isLauncherOverlayVisible(){
      return !!(launcherOverlayEl && !launcherOverlayEl.classList.contains("hidden"));
    }
    function isMissionOverlayVisible(){
      return !!(el.missionOverlay && !el.missionOverlay.classList.contains("hidden"));
    }
    function isInspectionOverlayVisible(){
      return !!(el.inspectionOverlay && !el.inspectionOverlay.classList.contains("hidden"));
    }
    function cacheDialogDockHome(dialogEl, dockState){
      if(!dialogEl || !dockState || dockState.homeParent) return;
      dockState.homeParent = dialogEl.parentNode || null;
      dockState.homeNextSibling = dialogEl.nextSibling || null;
    }
    function mountDialogToPanel(dialogEl, mountEl, dockState){
      if(!dialogEl || !mountEl || !dockState) return false;
      cacheDialogDockHome(dialogEl, dockState);
      if(dialogEl.parentNode !== mountEl){
        mountEl.appendChild(dialogEl);
      }
      dialogEl.classList.add("is-embedded-panel");
      return true;
    }
    function restoreDialogFromPanel(dialogEl, dockState){
      if(!dialogEl || !dockState) return;
      dialogEl.classList.remove("is-embedded-panel");
      if(dialogEl.parentNode === dockState.homeParent) return;
      returnNodeHome(dialogEl, dockState.homeParent, dockState.homeNextSibling);
    }
    function isServoControlVisible(){
      return !!(
        isMobileServoPanelVisible() ||
        (el.hardwareServoOverlay && !el.hardwareServoOverlay.classList.contains("hidden"))
      );
    }
    function getControlsPanelTitle(){
      if(isReplayScreenActive) return "DATA REPLAY";
      if(launcherPanelActive || isMobileLauncherPanelVisible()) return "LAUNCHER CONTROL";
      if(isMobileServoPanelVisible()) return "SERVO MOTOR CONTROL";
      if(missionPanelActive || isMobileMissionPanelVisible()) return "MISSION PROFILE";
      if(inspectionPanelActive || isMobileInspectionPanelVisible()) return "INSPECTION";
      return "CONTROL PANEL";
    }
    function syncControlsPanelTitle(){
      const title = getControlsPanelTitle();
      if(el.controlsCardTitle){
        el.controlsCardTitle.textContent = title;
      }
      if(el.mobileControlsHeadTitle){
        el.mobileControlsHeadTitle.textContent = (title === "CONTROL PANEL") ? getOperationModePanelTitle() : title;
      }
    }
    function updateNavActionState(){
      const replayActive = !!isReplayScreenActive;
      const replayToolsActive = replayActive && isReplayToolsPanelOpen();
      const launcherActive = !!launcherPanelActive || isLauncherOverlayVisible() || isMobileLauncherPanelVisible();
      const missionActive = !!missionPanelActive || isMissionOverlayVisible() || isMobileMissionPanelVisible();
      const inspectionActive = !!inspectionPanelActive || isInspectionOverlayVisible() || isMobileInspectionPanelVisible();
      const servoActive = isServoControlVisible();
      const panelModeActive = replayActive || launcherActive || missionActive || inspectionActive || servoActive;
      const controlsActive = replayToolsActive || (!isMobileLayout() &&
        document.documentElement.classList.contains("control-drawer-open") &&
        !panelModeActive);
      if(el.controlsToggleBtns && el.controlsToggleBtns.length){
        el.controlsToggleBtns.forEach(btn=>{
          btn.classList.toggle("is-active", controlsActive);
          if(replayActive) btn.setAttribute("aria-expanded", replayToolsActive ? "true" : "false");
        });
      }
      if(el.launcherOpenBtns && el.launcherOpenBtns.length){
        el.launcherOpenBtns.forEach(btn=>btn.classList.toggle("is-active", launcherActive));
      }
    }
    function setLauncherPanelVisible(show){
      launcherPanelActive = !!show;
      if(launcherPanelActive){
        setMissionPanelVisible(false);
        setInspectionPanelVisible(false);
        if(isReplayScreenActive){
          exitReplayMode();
        }
        if(el.controlsCard){
          el.controlsCard.classList.remove("devtools-mode");
        }
        if(el.controlsHeader){
          el.controlsHeader.classList.remove("hidden");
        }
      }
      if(el.controlsCard){
        el.controlsCard.classList.toggle("launcher-mode", launcherPanelActive);
      }
      if(el.launcherPanel){
        el.launcherPanel.setAttribute("aria-hidden", launcherPanelActive ? "false" : "true");
      }
      syncControlsPanelTitle();
      if(!launcherPanelActive){
        stopLauncherAuto();
      }
      updateNavActionState();
    }
    function setMissionPanelVisible(show){
      if(show && isFlightModeUi()) return;
      missionPanelActive = !!show;
      if(missionPanelActive){
        setOverlayVisible(el.missionOverlay, false);
        setLauncherPanelVisible(false);
        setInspectionPanelVisible(false);
        if(isReplayScreenActive){
          exitReplayMode();
        }
        if(el.controlsCard){
          el.controlsCard.classList.remove("devtools-mode");
        }
        if(el.controlsHeader){
          el.controlsHeader.classList.remove("hidden");
        }
        resetMissionToPresetList();
      }
      if(el.controlsCard){
        el.controlsCard.classList.toggle("mission-mode", missionPanelActive);
      }
      if(el.missionPanel){
        el.missionPanel.setAttribute("aria-hidden", missionPanelActive ? "false" : "true");
      }
      syncControlsPanelTitle();
      updateNavActionState();
    }
    function setInspectionPanelVisible(show){
      inspectionPanelActive = !!show;
      if(inspectionPanelActive){
        setOverlayVisible(el.inspectionOverlay, false);
        setLauncherPanelVisible(false);
        setMissionPanelVisible(false);
        if(isReplayScreenActive){
          exitReplayMode();
        }
        if(el.controlsCard){
          el.controlsCard.classList.remove("devtools-mode");
        }
        if(el.controlsHeader){
          el.controlsHeader.classList.remove("hidden");
        }
      }
      if(el.controlsCard){
        el.controlsCard.classList.toggle("inspection-mode", inspectionPanelActive);
      }
      if(el.inspectionPanel){
        el.inspectionPanel.setAttribute("aria-hidden", inspectionPanelActive ? "false" : "true");
      }
      syncControlsPanelTitle();
      updateNavActionState();
    }
    function resetControlsModesOnClose(){
      if(isReplayScreenActive){
        exitReplayMode({returnHome:true});
      }
      setMissionPanelVisible(false);
      setInspectionPanelVisible(false);
      setLauncherPanelVisible(false);
    }
    function isReplayToolsPanelOpen(){
      return document.documentElement.classList.contains("replay-tools-open");
    }
    function setReplayToolsPanelOpen(open){
      const next = !!open && !!isReplayScreenActive;
      document.documentElement.classList.toggle("replay-tools-open", next);
      if(el.replayToolsPanel){
        el.replayToolsPanel.classList.toggle("is-open", next);
        el.replayToolsPanel.setAttribute("aria-hidden", next ? "false" : "true");
      }
      updateNavActionState();
    }
    function toggleReplayToolsPanel(){
      setReplayToolsPanelOpen(!isReplayToolsPanelOpen());
    }

    function updateAbortButtonLabel(isTplus){
      const label = isTplus ? "STOP" : "ABORT";
      tplusUiActive = !!isTplus;
      if(el.abortBtn) el.abortBtn.textContent = label;
      updateDesktopNavAbortButton();
    }

    function setIgniteButtonLabel(key){
      const label = t(key);
      if(el.igniteLabel){
        el.igniteLabel.textContent = label;
      }
      if(el.igniteBtn && !el.igniteLabel) el.igniteBtn.textContent = label;
      
      if(el.mobileSequenceWideLabel) el.mobileSequenceWideLabel.textContent = label;
    }

    function toggleInput(node){
      if(!node) return;
      node.checked = !node.checked;
      node.dispatchEvent(new Event("change", {bubbles:true}));
    }
    function setInspectionStepInfo(key){
      const info = INSPECTION_STEP_INFO[key] || {};
      const label = info.labelKey ? t(info.labelKey) : (info.label || key || "-");
      const desc = info.descKey ? t(info.descKey) : (info.desc || "");
      if(el.inspectionStepLabel) el.inspectionStepLabel.textContent = label;
      if(el.inspectionStepDesc) el.inspectionStepDesc.textContent = desc;
    }
    function getInspectionStepLabel(key){
      const info = INSPECTION_STEP_INFO[key] || {};
      return info.labelKey ? t(info.labelKey) : (info.label || key || "-");
    }
    function buildInspectionFailMessage(failedKeys){
      const base = t("inspectionFailText");
      if(!failedKeys || !failedKeys.length){
        return base;
      }
      const labels = failedKeys.map(getInspectionStepLabel).filter(Boolean);
      if(!labels.length){
        return base;
      }
      return base + "<br>" + t("inspectionFailItemsLabel") + ": " + labels.join(", ");
    }

    function setInspectionStatusPills(state){
      const pill = el.inspectionStatusSingle;
      if(!pill) return;
      pill.classList.remove("is-active","is-running","is-ok","is-bad");
      let label = "-";
      if(state==="running"){
        pill.classList.add("is-active","is-running");
        label = t("inspectionChecking");
      }else if(state==="ok" || state==="skip"){
        pill.classList.add("is-active","is-ok");
        label = t("inspectionOk");
      }else if(state==="bad"){
        pill.classList.add("is-active","is-bad");
        label = t("inspectionNeed");
      }else{
        label = t("inspectionWait");
      }
      pill.textContent = label;
    }

    function setInspectionItemState(key,state,label){
      setInspectionStepInfo(key);
      if(!state){
        setInspectionStatusPills("idle");
        return;
      }
      if(state==="running") setInspectionStatusPills("running");
      else if(state==="ok") setInspectionStatusPills("ok");
      else if(state==="bad") setInspectionStatusPills("bad");
      else if(state==="skip") setInspectionStatusPills("skip");
    }

    function setInspectionResult(text, state){
      const targets = [];
      if(el.inspectionResult) targets.push(el.inspectionResult);
      if(el.inspectionPanelResults && el.inspectionPanelResults.length){
        el.inspectionPanelResults.forEach(node=>{ if(node) targets.push(node); });
      }
      if(!targets.length) return;
      targets.forEach(node=>{
        node.classList.remove("ok","error","running");
        if(state) node.classList.add(state);
        node.textContent = text;
      });
    }

    function resetInspectionUI(){
      inspectionRunning=false;
      controlAuthority=false;
      inspectionState="idle";
      inspectionLastFailedKeys = [];
      if(INSPECTION_STEPS.length){
        setInspectionItemState(INSPECTION_STEPS[0].key,"", t("inspectionWait"));
      }
      setInspectionResult(t("inspectionIdleText"),"neutral");
      updateInspectionPill();
      updateControlAccessUI(currentSt);
    }

    async function runInspectionSequence(){
      if(inspectionRunning) return;
      hideInspectionWarning();
      inspectionRunning=true;
      inspectionState="running";
      controlAuthority=false;
      inspectionLastFailedKeys = [];
      updateInspectionPill();
      setInspectionResult(t("inspectionRunningText"),"running");
      updateControlAccessUI(currentSt);

      let hasFail=false;
      const failedKeys = [];
      for(const step of INSPECTION_STEPS){
        setInspectionItemState(step.key,"running", t("inspectionChecking"));
        await delay(320);
        let ok=false;
        let skipped=false;
        try{ ok = !!step.check(); }catch(e){ ok=false; }
        if(step.key==="serial" && simEnabled){
          ok = true;
          skipped = true;
        }
        if(skipped){
          setInspectionItemState(step.key, "skip", t("inspectionSkip"));
        }else{
          setInspectionItemState(step.key, ok ? "ok" : "bad", ok ? t("inspectionOk") : t("inspectionNeed"));
        }
        if(!ok && !skipped){
          hasFail=true;
          failedKeys.push(step.key);
        }
        await delay(180);
      }

      inspectionRunning=false;
      inspectionState = hasFail ? "failed" : "passed";
      inspectionLastFailedKeys = hasFail ? failedKeys.slice() : [];

      if(hasFail){
        controlAuthority=false;
        setInspectionResult(t("inspectionFailText"),"error");
        showToast(t("inspectFailToast"),"notice");
        showInspectionWarning(inspectionLastFailedKeys);
        const failLabels = inspectionLastFailedKeys.map(getInspectionStepLabel).filter(Boolean).join(", ");
        addLogLine(failLabels ? (t("inspectFailLog") + " (" + failLabels + ")") : t("inspectFailLog"),"SAFE");
        playBeepPattern([
          {freq:440, dur:120, gap:80},
          {freq:440, dur:120, gap:80},
          {freq:440, dur:120, gap:0}
        ]);
      }else{
        controlAuthority=true;
        setInspectionResult(t("inspectionPassText"),"ok");
        showToast(t("inspectPassToast"),"success");
        addLogLine(t("inspectPassLog"),"SAFE");
        playBeepPattern([
          {freq:660, dur:140, gap:60},
          {freq:880, dur:140, gap:60},
          {freq:1100, dur:180, gap:0}
        ]);
      }
      const inspectionPassedNow = !hasFail;
      markInspectionSyncPending(inspectionPassedNow);
      await sendCommand({
        http:"/set?inspection=" + (inspectionPassedNow ? 1 : 0),
        ser:"/set?inspection=" + (inspectionPassedNow ? 1 : 0)
      }, false);
      setButtonsFromState(currentSt, lockoutLatched, sequenceActive);
      updateInspectionPill();
      return !hasFail;
    }

    function openInspectionFromUI(){
      if(!connOk && !simEnabled){
        showToast(t("inspectionOpenToast"), "notice");
        return;
      }
      showInspection();
    }

    function showInspection(){
      hideInspectionWarning();
      setInspectionPanelVisible(false);
      setMobileInspectionPanelVisible(false);
      setOverlayVisible(el.inspectionOverlay, false);
      resetInspectionUI();
      runInspectionSequence();
    }
    function hideInspection(){
      hideInspectionWarning();
      if(isMobileInspectionPanelVisible()){
        setMobileInspectionPanelVisible(false);
      }
      if(inspectionPanelActive){
        setInspectionPanelVisible(false);
      }
      setOverlayVisible(el.inspectionOverlay, false);
    }

    function showControlsModal(){
      hideMobileControlsPanel();
      closeIgnitionModals();
      if(!el.controlsOverlay || !el.controlsOverlaySlot || !el.controlsCard) return;
      if(!isMobileLayout()){
        setDesktopControlDrawerOpen(true);
        return;
      }
      if(!controlsCardParent){
        controlsCardParent = el.controlsCard.parentNode;
        controlsCardNext = el.controlsCard.nextSibling;
      }
      el.controlsCard.classList.remove(CONTROLS_MOBILE_CLASS);
      el.controlsOverlaySlot.appendChild(el.controlsCard);
      if(el.controlsOverlayClose){
        el.controlsCard.appendChild(el.controlsOverlayClose);
      }
      el.controlsOverlay.classList.remove("hidden");
      updateNavActionState();
    }
    function hideControlsModal(){
      setDesktopControlDrawerOpen(false);
      if(!el.controlsOverlay || !el.controlsCard || !controlsCardParent) return;
      resetControlsModesOnClose();
      el.controlsOverlay.classList.add("hidden");
      returnNodeHome(el.controlsCard, controlsCardParent, controlsCardNext);
      if(el.controlsCard && window.matchMedia("(max-width: 600px)").matches){
        el.controlsCard.classList.add(CONTROLS_MOBILE_CLASS);
      }
      if(el.controlsOverlayClose){
        el.controlsOverlay.appendChild(el.controlsOverlayClose);
      }
      updateNavActionState();
    }

    // KST 시각 표시
    const GPS_CLOCK_DAY_MS = 86400000;
    const GPS_CLOCK_KST_OFFSET_MS = 9 * 60 * 60 * 1000;
    const GPS_CLOCK_STALE_MS = 6000;
    let gpsClockUtcMs = NaN;
    let gpsClockReceivedAtMs = 0;

    function formatClockPartsFromMs(msOfDay, includeSeconds){
      const totalSeconds = Math.floor((((msOfDay % GPS_CLOCK_DAY_MS) + GPS_CLOCK_DAY_MS) % GPS_CLOCK_DAY_MS) / 1000);
      const hour = String(Math.floor(totalSeconds / 3600)).padStart(2, "0");
      const minute = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, "0");
      if(!includeSeconds) return hour + ":" + minute;
      const second = String(totalSeconds % 60).padStart(2, "0");
      return hour + ":" + minute + ":" + second;
    }

    function syncGpsClockFromTelemetry(data){
      if(!data) return;
      const utcRaw = data.gps_utc_ms ?? data.gpsUtcMs ?? data.utc_ms ?? null;
      const validRaw = data.gps_time_valid ?? data.gpsTimeValid ?? data.time_valid ?? null;
      const fixRaw = data.gps_fix ?? data.gpsFix ?? data.fix ?? null;
      if(validRaw == null && fixRaw == null) return;
      const utcMs = Number(utcRaw);
      const valid = validRaw === true ||
        validRaw === 1 ||
        String(validRaw).trim().toLowerCase() === "1" ||
        String(validRaw).trim().toLowerCase() === "true";
      const fixValid = fixRaw === true ||
        fixRaw === 1 ||
        String(fixRaw).trim().toLowerCase() === "1" ||
        String(fixRaw).trim().toLowerCase() === "true";
      if(fixValid && valid && Number.isFinite(utcMs) && utcMs >= 0 && utcMs < GPS_CLOCK_DAY_MS){
        gpsClockUtcMs = utcMs;
        gpsClockReceivedAtMs = Date.now();
        return;
      }
      gpsClockUtcMs = NaN;
      gpsClockReceivedAtMs = 0;
    }

    function getKstClockState(includeSeconds){
      const nowMs = Date.now();
      const gpsValid = Number.isFinite(gpsClockUtcMs) &&
        gpsClockReceivedAtMs > 0 &&
        (nowMs - gpsClockReceivedAtMs) <= GPS_CLOCK_STALE_MS;
      if(gpsValid){
        const elapsedMs = Math.max(0, nowMs - gpsClockReceivedAtMs);
        return {
          text: formatClockPartsFromMs(gpsClockUtcMs + elapsedMs + GPS_CLOCK_KST_OFFSET_MS, includeSeconds),
          source: "GPS"
        };
      }
      const now = new Date();
      const opts = { hour:"2-digit", minute:"2-digit", hour12:false, timeZone:"Asia/Seoul" };
      if(includeSeconds) opts.second = "2-digit";
      return {
        text: now.toLocaleTimeString("ko-KR", opts),
        source: "LOCAL"
      };
    }

    function getCompactHudClockText(){
      return getKstClockState(false).text;
    }

    function formatMobileSequenceTime(raw){
      const text = String(raw || "").trim();
      const prefix = /T\+/.test(text) ? "T+" : "T-";
      const match = text.match(/(\d{1,}):(\d{2})/);
      if(!match) return prefix + "00:00";
      const minutes = String(Number(match[1]) || 0).padStart(2, "0");
      return prefix + minutes + ":" + match[2];
    }

    function syncMobileSequenceTime(){
      const countdownText = el.countdown ? el.countdown.textContent : "";
      const formatted = formatMobileSequenceTime(countdownText);
      if(el.mobileSequenceTime) el.mobileSequenceTime.textContent = formatted;
      if(el.mobileSequenceNavTime) el.mobileSequenceNavTime.textContent = formatted;
    }

    function formatVirtualMissionTime(ms){
      const value = Math.max(0, Math.round(Number(ms) || 0));
      const minutes = Math.floor(value / 60000);
      const seconds = Math.floor((value % 60000) / 1000);
      const centiseconds = Math.floor((value % 1000) / 10);
      return String(minutes).padStart(2, "0") + ":" +
        String(seconds).padStart(2, "0") + ":" +
        String(centiseconds).padStart(2, "0");
    }

    function updateVirtualMissionButtonUi(){
      const realSequenceBusy = !!(
        sequenceActive ||
        isFirmwareSequenceRunningState(currentSt) ||
        localTplusActive ||
        isReplayDataSourceActive ||
        isForcedMissionKeptFromLaunch()
      );
      if(el.virtualMissionBtn){
        el.virtualMissionBtn.disabled = virtualMissionActive || realSequenceBusy;
        el.virtualMissionBtn.classList.toggle("is-running", virtualMissionActive);
        el.virtualMissionBtn.setAttribute(
          "aria-label",
          virtualMissionActive ? "시간 기반 강제 미션 진행 중" : "시간 기반 강제 미션 시작"
        );
      }
      if(el.virtualMissionBtnLabel){
        el.virtualMissionBtnLabel.textContent = virtualMissionActive ? "강제 미션 진행 중" : "미션 강제 구동";
      }
      if(el.virtualMissionBtnStatus){
        el.virtualMissionBtnStatus.textContent = virtualMissionActive ? "T+ ACTIVE" : "TIME BASED";
      }
      if(el.mobileVirtualMissionBtn){
        el.mobileVirtualMissionBtn.disabled = virtualMissionActive || realSequenceBusy;
        el.mobileVirtualMissionBtn.classList.toggle("is-active", virtualMissionActive);
        el.mobileVirtualMissionBtn.setAttribute(
          "aria-label",
          virtualMissionActive ? "시간 기반 강제 미션 진행 중" : "시간 기반 강제 미션 시작"
        );
      }
      if(el.mobileVirtualMissionStatus){
        el.mobileVirtualMissionStatus.textContent = virtualMissionActive ? "진행중" : "대기";
        el.mobileVirtualMissionStatus.className =
          "mobile-quick-state pill " + (virtualMissionActive ? "pill-blue" : "pill-gray");
      }
    }

    function missionStandbyPhysicalArmValue(data){
      if(!data || typeof data !== "object") return null;
      const physicalRaw = data.sp ?? data.arm_physical ?? data.swPhysical;
      const physical = physicalRaw == null ? NaN : Number(physicalRaw);
      if(Number.isFinite(physical)) return physical !== 0;
      const armLockRaw = data.al ?? data.arm_lock;
      const effectiveRaw = data.s ?? data.sw;
      const armLock = armLockRaw == null ? NaN : Number(armLockRaw);
      const effective = effectiveRaw == null ? NaN : Number(effectiveRaw);
      // Effective ARM reflects the physical input only while software ARM lock
      // is explicitly off. Otherwise the physical state remains unknown.
      if(Number.isFinite(armLock) && armLock === 0 && Number.isFinite(effective)){
        return effective !== 0;
      }
      return null;
    }

    function missionStandbyUnsafeStageIds(){
      const unsafe = [];
      if(stageTelemetryModeActive){
        [1, 2].forEach((stageId)=>{
          if(stageId === 2 && !flashLinkUiStage2Mode) return;
          const stage = stageTelemetryStore[stageId];
          if(!stage || !stage.connected || !stage.valid) return;
          if(missionStandbyPhysicalArmValue(stage.data) === false) unsafe.push(stageId);
        });
        return unsafe;
      }
      if(missionStandbyPhysicalArmValue(latestTelemetry) === false){
        unsafe.push(cameraHudActiveStageId === 2 ? 2 : 1);
      }
      return unsafe;
    }

    function hideMissionArmRiskWarning(){
      setOverlayVisible(el.missionArmRiskOverlay, false);
    }

    function showMissionArmRiskWarning(stageIds, reason){
      hideMobileControlsPanel();
      const stages = Array.from(new Set((stageIds || []).filter(id=>id === 1 || id === 2)));
      const stagePrefix = stages.length && !isSingleStageMission() ? stages.map(id=>id + "단부").join(" · ") : "에비오닉스";
      const mode = reason || "released";
      let title = "ARM 해제 상태 감지";
      let body = "미션 대기를 중단하고 실행 권한을 회수했습니다. 안전 모드와 ARM 잠금이 적용되었습니다.";
      let stageText = stagePrefix + " 물리 ARM이 이미 해제되어 있습니다.";
      let note = "기체와 점화 계통 확인 후 물리 ARM 재설정 → 설비 점검 순서로 진행하세요.";
      if(mode === "contact"){
        title = "ARM 신호 불안정";
        body = "ARM 입력이 반복해서 전환되어 미션 권한을 회수하고 안전 모드로 전환했습니다.";
        stageText = stagePrefix + " ARM 커넥터·센서·배선을 점검하세요.";
        note = "접점이 안정된 뒤 물리 ARM 재설정 → 설비 점검 순서로 다시 진행하세요.";
      }else if(mode === "contact-flight"){
        title = "ARM 신호 불안정";
        body = "비행 중 ARM 접점 불안정이 감지되었습니다. 진행 중인 복구 시퀀스는 안전을 위해 계속 실행합니다.";
        stageText = stagePrefix + " ARM 커넥터·센서·배선을 회수 후 점검하세요.";
        note = "비행 종료 전에는 발사체에 접근하지 말고 원격 텔레메트리 상태를 계속 확인하세요.";
      }else if(mode === "launch"){
        title = "발사 감지 비정상";
        body = missionStageText("점화 출력이 끝난 뒤에도 1단 ARM 해제가 확인되지 않았습니다. 발사 여부가 불명확합니다.");
        stageText = "발사체에 접근하지 말고 충분한 안전 대기 시간을 확보하세요.";
        note = "원격 상태와 점화 계통을 먼저 확인한 뒤 현장 안전 절차에 따라 접근하세요.";
      }else if(mode === "thrust-validation"){
        title = "추력 감지 검증 실패";
        body = "추력 비행 감지 후 1초 안에 물리 ARM 해제가 확인되지 않아 미션 대기로 복귀했습니다.";
        stageText = stagePrefix + " ARM 케이블·커넥터와 IMU 고정 상태를 점검하세요.";
        note = "발사 여부가 불명확하므로 원격 상태를 확인하고 충분한 안전 대기 후 접근하세요.";
      }
      if(el.missionArmRiskTitle) el.missionArmRiskTitle.textContent = title;
      if(el.missionArmRiskText) el.missionArmRiskText.textContent = body;
      if(el.missionArmRiskStage) el.missionArmRiskStage.textContent = stageText;
      if(el.missionArmRiskNote) el.missionArmRiskNote.textContent = note;
      setOverlayVisible(el.missionArmRiskOverlay, true);
    }

    async function enforceMissionStandbySafety(stageIds){
      markInspectionSyncPending(false);
      applyInspectionAuthorityFromTelemetry(0);
      applyBoardControlUiValue("safety", true);
      applyBoardControlUiValue("armLock", true);
      setButtonsFromState(currentSt, lockoutLatched, sequenceActive);
      showMissionArmRiskWarning(stageIds);
      addLogLine("미션 대기 거부 · 물리 ARM 해제 · 권한 회수 및 안전 모드 적용", "SAFETY");
      const result = await sendCommand({
        http:"/set?safe=1&arm_lock=1&inspection=0",
        ser:"/set?safe=1&arm_lock=1&inspection=0"
      }, true);
      if(!result || !result.ok){
        showToast("기체가 안전 상태인지 확인하지 못했습니다\n절대 접근하지 말고 전원을 차단하세요.", "error", {
          key:"mission-standby-safety-failed",
          duration:7000
        });
      }
    }

    function updateMissionStandbyButtonUi(){
      const waiting = !!missionStandbyUiActive;
      const busy = !!(
        virtualMissionActive || sequenceActive || isFirmwareSequenceRunningState(currentSt) ||
        localTplusActive || isReplayDataSourceActive
      );
      const launchGuard = getLaunchGuard();
      const blocked = isAraeaFlightSimulation() ? isAraeaSimulationRunning() && !simState.landed : !waiting && (
        busy || lockoutLatched || safetyModeEnabled || !isControlUnlocked() ||
        !(connOk || serialConnected || simEnabled) || launchGuard.blocked || currentSt !== 0
      );
      if(el.missionStandbyBtn){
        el.missionStandbyBtn.disabled = waiting || blocked;
        el.missionStandbyBtn.classList.toggle("is-running", waiting);
        el.missionStandbyBtn.setAttribute("aria-label", waiting
          ? missionStageText("1단 발사 감지 대기 중")
          : "유선 점화 발사 감지 대기 시작");
      }
      if(el.missionStandbyBtnLabel){
        el.missionStandbyBtnLabel.textContent = waiting ? "발사 감지 대기" : "미션 대기";
      }
      if(el.missionStandbyBtnStatus){
        el.missionStandbyBtnStatus.textContent = waiting ? "WAITING" : "READY";
        el.missionStandbyBtnStatus.className = "pill " + (waiting ? "pill-blue" : "pill-gray");
      }
      if(el.mobileMissionStandbyBtn){
        el.mobileMissionStandbyBtn.disabled = waiting || blocked;
        el.mobileMissionStandbyBtn.classList.toggle("is-active", waiting);
      }
      if(el.mobileMissionStandbyStatus){
        el.mobileMissionStandbyStatus.textContent = waiting ? "감지 대기" : "준비";
        el.mobileMissionStandbyStatus.className =
          "mobile-quick-state pill " + (waiting ? "pill-blue" : "pill-gray");
      }
    }

    // The firmware runs the forced mission with the times stored on the board.
    function getForcedMissionTimes(){
      const ch1Ms = Math.max(0, Number(uiSettings.missionStage1SeparationBackupMs) || 0);
      return {ch1Ms, ch2Ms:ch1Ms + Math.max(0, Number(uiSettings.missionStage1EjectionDelayMs) || 0)};
    }
    function formatForcedMissionSeconds(ms){
      return String(Number((ms / 1000).toFixed(2))) + "초";
    }

    function updateMissionStandbyReviewValues(){
      const single = isSingleStageMission();
      syncMissionStageLabels();
      const sec = value=>(Math.max(0, Number(value) || 0) / 1000).toFixed(1) + " s";
      const force = getForcedMissionTimes();
      if(el.missionForceS1Time) el.missionForceS1Time.textContent = "T+" + (force.ch1Ms / 1000).toFixed(1);
      if(el.missionForceS2Time) el.missionForceS2Time.textContent = "T+" + (force.ch2Ms / 1000).toFixed(1);
      if(el.missionForceS1Action) el.missionForceS1Action.textContent = single ? DROGUE_EJECTION_LABEL + " · CH" + ARAEA_PYRO.drogue : "CH1 서보 " + uiSettings.missionStage1SeparationAngleDeg + "°";
      if(el.missionForceS2Action) el.missionForceS2Action.textContent = (single ? MAIN_EJECTION_LABEL + " · CH" + ARAEA_PYRO.main : "CH2 서보 " + uiSettings.missionStage1EjectionAngleDeg + "°") + " · 파인딩 버저";
      if(el.missionReviewS1Separation){
        el.missionReviewS1Separation.textContent = "T+" + sec(uiSettings.missionStage1SeparationBackupMs) + (single ? " 백업" : " · " + uiSettings.missionStage1SeparationAngleDeg + "°");
      }
      if(el.missionReviewS1Ejection){
        el.missionReviewS1Ejection.textContent = (single ? "Drogue +" : "2단 ARM +") + sec(uiSettings.missionStage1EjectionDelayMs) + (single ? "" : " · " + uiSettings.missionStage1EjectionAngleDeg + "°");
      }
      if(el.missionReviewLinkFallback){
        el.missionReviewLinkFallback.textContent = "단분리 +" + sec(uiSettings.missionStage1EjectionDelayMs);
      }
      if(el.missionReviewLinkLoss){
        el.missionReviewLinkLoss.textContent = sec(uiSettings.missionLinkLossMs) + " 연속 미수신";
      }
      if(el.missionReviewLaunchGrace){
        el.missionReviewLaunchGrace.textContent = "점화 종료 +" + sec(uiSettings.missionLaunchGraceMs);
      }
      if(el.missionReviewS2Ejection){
        el.missionReviewS2Ejection.textContent = "단분리 +8초 이후 어포지 우선 · 단분리 +" + sec(uiSettings.missionStage2EjectionDelayMs) + " 백업 · " + uiSettings.missionStage2EjectionAngleDeg + "°";
      }
    }

    async function refreshMissionTimingFromBoard(){
      if(simEnabled) return true;
      if(serialConnected){
        const reply = await requestSerialSettingsAck(1400);
        return !!(reply && reply.ok);
      }
      try{
        const data = await fetchJsonTimeout("/data_full", 1400);
        if(!data || typeof data !== "object") return false;
        let complete = true;
        MISSION_BOARD_SETTINGS.forEach((setting)=>{
          const raw = data[setting.wire];
          if(raw == null || !isFinite(Number(raw))){ complete = false; return; }
          uiSettings[setting.key] = clampToRange(setting, Number(raw));
        });
        if(complete){ saveSettings(); applySettingsToUI(); }
        return complete;
      }catch(_e){
        return false;
      }
    }

    async function confirmMissionStandbyFromUi(){
      setOverlayVisible(el.missionStandbyReviewOverlay, false);
      if(!(await ensureFlightLoggingForMission("미션 대기"))) return;
      const unsafeStages = missionStandbyUnsafeStageIds();
      if(unsafeStages.length){
        await enforceMissionStandbySafety(unsafeStages);
        return;
      }
      // A launch condition may have been lost while the review window was open.
      const launchGuard = getLaunchGuard();
      if(launchGuard.blocked){
        showLaunchGuardToast(launchGuard);
        return;
      }
      const result = await sendAnsweredCommand({http:"/mission_standby", ser:"/mission_standby"}, "MISSION_STANDBY", true);
      if(!result.ok){
        if(wasRefusalExplained(result)) return;
        const reason = result.reason;
        if(reason.indexOf("ARM_RELEASED_SAFE_MODE") >= 0 || reason.indexOf("ARM_UNSAFE") >= 0){
          await enforceMissionStandbySafety([]);
          return;
        }
        showToast("미션 대기를 시작하지 못했습니다\n" + noticeReason(reason), "error", {
          key:"mission-standby-failed",
          duration:4500
        });
        return;
      }
      userWaitingLocal = true;
      missionStandbyUiActive = true;
      updateMissionStandbyButtonUi();
      setButtonsFromState(currentSt, lockoutLatched, true);
      addLogLine(missionStageText("미션 대기 · 1단 ARM 해제 시 즉시 T+ 및 미션 제어권 획득"), "MISSION");
      showToast(missionStageText("미션 대기를 시작했습니다\n1단 ARM이 풀리면 이륙으로 판단합니다. 접근하지 마세요."), "success", {
        key:"mission-standby-active",
        duration:4200
      });
    }

    async function startMissionStandbyFromUi(){
      if(isAraeaFlightSimulation()) return startAraeaFlightSimulation();
      if(missionStandbyUiActive || sequenceActive) return;
      if(!(await ensureFlightLoggingForMission("미션 대기"))) return;
      const unsafeStages = missionStandbyUnsafeStageIds();
      if(unsafeStages.length){
        await enforceMissionStandbySafety(unsafeStages);
        return;
      }
      const launchGuard = getLaunchGuard();
      if(launchGuard.blocked){
        showLaunchGuardToast(launchGuard);
        return;
      }
      if(lockoutLatched || safetyModeEnabled || !isControlUnlocked()){
        showToast(!isControlUnlocked()
          ? "먼저 설비 점검을 해야 합니다\n점검을 통과하면 미션 대기를 시작할 수 있습니다."
          : "지금은 미션 대기를 시작할 수 없습니다\n안전 모드나 제어 잠금을 풀고 다시 시도하세요.", "notice", {
          key:"mission-standby-blocked"
        });
        return;
      }
      if(!(connOk || serialConnected || simEnabled)){
        showToast("기체 보드가 연결되지 않았습니다\n연결한 뒤 미션 대기를 시작하세요.", "notice", {key:"mission-standby-link"});
        return;
      }
      hideMobileControlsPanel();
      const settingsReady = await refreshMissionTimingFromBoard();
      if(!settingsReady){
        showToast("미션 대기를 시작하지 않았습니다\n보드에 저장된 미션 시간을 확인하지 못했습니다. 연결을 확인하세요.", "error", {
          key:"mission-settings-unavailable",
          duration:5200
        });
        return;
      }
      updateMissionStandbyReviewValues();
      setOverlayVisible(el.missionStandbyReviewOverlay, true);
    }

    function renderVirtualMissionUi(nowMs){
      if(!virtualMissionActive) return;
      const elapsedMs = Math.max(0, Number(nowMs || Date.now()) - virtualMissionStartMs);
      const timeLabel = "T+ " + formatVirtualMissionTime(elapsedMs);

      if(el.countdown) el.countdown.textContent = timeLabel;
      if(el.countdownMobile) el.countdownMobile.textContent = timeLabel;
      
      syncMobileSequenceTime();

      const {ch1Ms, ch2Ms} = virtualMissionTimes;
      const single = isSingleStageMission();
      const drogueCh = single ? ARAEA_PYRO.drogue : 1, mainCh = single ? ARAEA_PYRO.main : 2;
      let statusText = "시간 기반 강제 미션 실행 중";
      let statusPillText = "FORCED";
      if(elapsedMs >= ch2Ms){
        statusText = "강제 CH" + mainCh + " · " + (single ? MAIN_EJECTION_LABEL : "회수 시퀀스");
        statusPillText = "CH" + mainCh;
        if(!virtualMissionCh2Logged){
          virtualMissionCh2Logged = true;
          addLogLine("강제 미션 CH" + mainCh + " 시점 도달 · T+" + (ch2Ms / 1000).toFixed(3) + " s", "MISSION");
          showToast(single
            ? "이륙 " + formatForcedMissionSeconds(ch2Ms) + " 후: " + MAIN_EJECTION_LABEL + "(CH" + mainCh + ") 시점입니다\n접근하지 말고 실제로 사출됐는지 확인하세요."
            : "이륙 " + formatForcedMissionSeconds(ch2Ms) + " 후: 서보 CH2가 움직일 시점입니다\n실제로 움직였는지 확인하세요.", "info", {key:"virtual-mission-ch2"});
        }
      }else if(elapsedMs >= ch1Ms){
        statusText = "강제 CH" + drogueCh + " · " + (single ? DROGUE_EJECTION_LABEL : "단분리 시퀀스");
        statusPillText = "CH" + drogueCh;
        if(!virtualMissionCh1Logged){
          virtualMissionCh1Logged = true;
          addLogLine("강제 미션 CH" + drogueCh + " 시점 도달 · T+" + (ch1Ms / 1000).toFixed(3) + " s", "MISSION");
          showToast(single
            ? "이륙 " + formatForcedMissionSeconds(ch1Ms) + " 후: " + DROGUE_EJECTION_LABEL + "(CH" + drogueCh + ") 시점입니다\n접근하지 말고 실제로 사출됐는지 확인하세요."
            : "이륙 " + formatForcedMissionSeconds(ch1Ms) + " 후: 서보 CH1이 움직일 시점입니다\n실제로 움직였는지 확인하세요.", "info", {key:"virtual-mission-ch1"});
        }
      }

      if(el.statusPill){
        el.statusPill.className = "status-seq";
        el.statusPill.textContent = statusPillText;
      }
      
      if(el.statusText) el.statusText.textContent = statusText;
      
      if(el.sequenceStatusDesktop) el.sequenceStatusDesktop.textContent = "강제";
      if(el.mobileSequenceWideStatus) el.mobileSequenceWideStatus.textContent = "강제";
      if(el.mobileSequenceStatusText) el.mobileSequenceStatusText.textContent = statusText;
      if(el.mobileSequenceStatusPill){
        el.mobileSequenceStatusPill.textContent = statusPillText;
        el.mobileSequenceStatusPill.className = "mobile-sequence-status-pill status-seq";
      }
      if(el.quickState){
        el.quickState.innerHTML = '<span class="num">FORCED</span>';
        setQuickItemStatus(el.quickState, "warn");
      }

      updateVirtualMissionButtonUi();
      syncCountdownInlineStatus();
      
      syncExpandedHud();

      if(elapsedMs >= ch2Ms + VIRTUAL_MISSION_END_MS){
        stopVirtualMission("complete");
      }
    }

    function stopVirtualMission(reason, refusal){
      if(!virtualMissionActive) return;
      if(virtualMissionTimer != null){
        clearInterval(virtualMissionTimer);
        virtualMissionTimer = null;
      }
      const completed = reason === "complete";
      virtualMissionActive = false;
      virtualMissionStartMs = 0;
      virtualMissionCh1Logged = false;
      virtualMissionCh2Logged = false;
      updateVirtualMissionButtonUi();
      setButtonsFromState(currentSt, lockoutLatched, sequenceActive);
      setStatusFromState(
        currentSt,
        !!(latestTelemetry && latestTelemetry.ic === 1),
        false,
        lockoutLatched,
        sequenceActive,
        false
      );
      if(el.countdown && (!connOk || !window.__flashLastSample)){
        el.countdown.textContent = "T- --:--:--";
        if(el.countdownMobile) el.countdownMobile.textContent = "T- --:--:--";
        
        syncMobileSequenceTime();
      }
      if(completed){
        addLogLine("시간 기반 강제 미션 타임라인 완료", "MISSION");
        showToast("강제 미션이 끝났습니다", "success", {key:"virtual-mission-complete"});
      }else if(reason === "failed"){
        addLogLine("강제 미션 명령 전송 실패", "ERR");
        showToast("강제 미션을 시작하지 못했습니다\n" + (refusal || "보드 연결을 확인하고 다시 시도하세요."), "error", {key:"forced-mission-failed"});
      }else if(reason === "board"){
        addLogLine("실제 보드 시퀀스 감지 · 가상 미션 자동 종료", "VIRTUAL");
        showToast("가상 미션을 멈췄습니다\n보드에서 실제 시퀀스가 시작됐습니다. 접근하지 마세요.", "notice", {key:"virtual-mission-board"});
      }else{
        addLogLine("강제 미션 사용자 중단 · 대기 중인 " + (isSingleStageMission() ? "사출" : "서보") + " 동작 취소", "MISSION");
        showToast("강제 미션을 멈췄습니다", "notice", {key:"virtual-mission-stop"});
      }
    }

    function canStartForcedTimedMission(){
      return !(
        virtualMissionActive ||
        sequenceActive ||
        isFirmwareSequenceRunningState(currentSt) ||
        localTplusActive ||
        isReplayDataSourceActive ||
        safetyModeEnabled ||
        lockoutLatched ||
        isForcedMissionKeptFromLaunch()
      );
    }
    // ARAEA-I uses the forced mission for ground tests only, so not while the vehicle waits for its launch.
    function isForcedMissionKeptFromLaunch(){
      return missionStandbyUiActive && isSingleStageMission();
    }

    function hideMissionForceConfirm(){
      setOverlayVisible(el.missionForceOverlay, false);
    }

    function showMissionForceConfirm(){
      if(isAraeaFlightSimulation()) return startAraeaFlightSimulation();
      hideMobileControlsPanel();
      if(!canStartForcedTimedMission()){
        const message = safetyModeEnabled
          ? "안전 모드에서는 강제 미션을 할 수 없습니다\n안전 모드를 끈 뒤 다시 시도하세요."
          : isForcedMissionKeptFromLaunch()
          ? "발사 대기 중에는 강제 미션을 할 수 없습니다\n강제 미션은 지상 시험에서만 사용합니다. 미션 대기를 끝낸 뒤 다시 시도하세요."
          : "지금은 강제 미션을 할 수 없습니다\n다른 시퀀스가 진행 중이거나 제어가 잠겨 있습니다.";
        showToast(message, lockoutLatched ? "error" : "notice", {key:"forced-mission-blocked"});
        return;
      }
      if(!isControlUnlocked()){
        showToast(t("inspectionRequiredToast"), "notice", {key:"forced-mission-inspection"});
        return;
      }
      if(!(connOk || serialConnected || simEnabled)){
        showToast("기체 보드가 연결되지 않았습니다\n연결한 뒤 강제 미션을 시작하세요.", "notice", {key:"forced-mission-link"});
        return;
      }
      updateMissionStandbyReviewValues();
      setOverlayVisible(el.missionForceOverlay, true);
    }

    async function confirmForcedTimedMission(){
      if(isAraeaFlightSimulation()){
        hideMissionForceConfirm();
        return startAraeaFlightSimulation();
      }
      if(!canStartForcedTimedMission()){
        hideMissionForceConfirm();
        showToast("강제 미션을 시작하지 않았습니다\n확인하는 사이에 기체 상태가 바뀌었습니다. 다시 확인하세요.", "notice", {key:"forced-mission-state-changed"});
        return;
      }
      hideMissionForceConfirm();
      if(
        !isControlUnlocked() ||
        !(connOk || serialConnected || simEnabled)
      ){
        showToast("강제 미션을 시작할 수 없습니다\n설비 점검과 기체 보드 연결을 다시 확인하세요.", "notice", {key:"forced-mission-preflight"});
        return;
      }
      virtualMissionActive = true;
      virtualMissionStartMs = Date.now();
      virtualMissionTimes = getForcedMissionTimes();
      virtualMissionCh1Logged = false;
      virtualMissionCh2Logged = false;
      const single = isSingleStageMission();
      addLogLine("펌웨어 시간 기반 강제 미션 요청 · " + (single ? "지상 시험 · 사출 CH" + ARAEA_PYRO.drogue + "·CH" + ARAEA_PYRO.main + " 작동" : "파이로 출력 없음"), "MISSION");
      showToast("강제 미션을 요청했습니다\n" + formatForcedMissionSeconds(virtualMissionTimes.ch1Ms) + "와 " + formatForcedMissionSeconds(virtualMissionTimes.ch2Ms) + " 뒤에 실제 " + (single ? "사출 장치가 작동합니다" : "서보가 움직입니다") + ". 접근하지 마세요.", "warn", {key:"forced-mission-start"});
      setButtonsFromState(currentSt, lockoutLatched, sequenceActive);
      renderVirtualMissionUi(virtualMissionStartMs);
      virtualMissionTimer = setInterval(()=>renderVirtualMissionUi(Date.now()), 40);
      const result = await sendAnsweredCommand({http:"/mission_force_timed", ser:"/mission_force_timed"}, "MISSION_FORCE_TIMED", true);
      if(!result.ok) stopVirtualMission("failed", result.refused ? noticeReason(result.reason) : "");
    }

    function toggleVirtualMission(){
      if(virtualMissionActive) return;
      showMissionForceConfirm();
    }

    function updateKstClock(){
      updateDesktopSystemClock();
      const fullState = getKstClockState(true);
      const compactState = getKstClockState(false);
      const sourceText = "KST · " + fullState.source;
      const compactSourceText = "KST · " + compactState.source;
      
      if(el.mobileSequenceClock) el.mobileSequenceClock.textContent = fullState.text;
      if(el.mobileSequenceClockSource) el.mobileSequenceClockSource.textContent = sourceText;
      if(el.gyro3dHudTimeCompact) el.gyro3dHudTimeCompact.textContent = compactState.text;
      if(el.gyro3dHudClockSourceCompact) el.gyro3dHudClockSourceCompact.textContent = compactSourceText;
      syncMobileSequenceTime();
    }

    function trimArrayToMax(list, maxLen, chunkSize){
      if(!Array.isArray(list)) return;
      const max = Math.max(0, Math.round(Number(maxLen) || 0));
      if(max <= 0){
        list.length = 0;
        return;
      }
      const chunk = Math.max(1, Math.round(Number(chunkSize) || 1));
      if(list.length <= max + chunk) return;
      list.splice(0, list.length - max);
    }

    function lowerBoundNumber(list, value){
      let lo = 0;
      let hi = Array.isArray(list) ? list.length : 0;
      while(lo < hi){
        const mid = (lo + hi) >> 1;
        if(Number(list[mid]) < value) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }

    function upperBoundNumber(list, value){
      let lo = 0;
      let hi = Array.isArray(list) ? list.length : 0;
      while(lo < hi){
        const mid = (lo + hi) >> 1;
        if(Number(list[mid]) <= value) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }

    function getViewIndices(data, view, timeData){
      const len=data.length;
      if(len===0) return {start:0,end:-1};
      const timeline = Array.isArray(timeData) && timeData.length === len
        ? timeData
        : chartTimeHistory;

      if(view && view.windowMs && timeline.length === len){
        let windowMs = view.windowMs;
        const allowSmallWindow = !!view.allowSmallWindow;
        if(windowMs < CHART_WINDOW_MS_MIN) windowMs = allowSmallWindow ? Math.max(1000, windowMs) : CHART_WINDOW_MS_MIN;
        if(windowMs > CHART_WINDOW_MS_MAX) windowMs = CHART_WINDOW_MS_MAX;

        const lastTime = timeline[len - 1] || 0;
        let startMs = view.startMs;
        if(startMs == null || timeline !== chartTimeHistory) startMs = lastTime - windowMs;
        const endMs = startMs + windowMs;

        const start = Math.min(len - 1, lowerBoundNumber(timeline, startMs));
        const end = Math.max(start, Math.min(len - 1, upperBoundNumber(timeline, endMs) - 1));
        return {start, end};
      }

      let windowSize=view.window||len;
      if(windowSize<2) windowSize=2;
      if(windowSize>len) windowSize=len;
      let start=view.start||0;
      if(start<0) start=0;
      if(start+windowSize>len) start=len-windowSize;
      return {start:start,end:start+windowSize-1};
    }

    function colorToRgba(hex, alpha){
      if(!hex) hex="#000000";
      if(hex[0]==="#") hex=hex.substring(1);
      if(hex.length===3) hex=hex[0]+hex[0]+hex[1]+hex[1]+hex[2]+hex[2];
      const r=parseInt(hex.substring(0,2),16)||0;
      const g=parseInt(hex.substring(2,4),16)||0;
      const b=parseInt(hex.substring(4,6),16)||0;
      return "rgba("+r+","+g+","+b+","+alpha+")";
    }

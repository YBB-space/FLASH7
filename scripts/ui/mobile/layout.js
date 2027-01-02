/* FLASH7 presentation: mobile/layout.js. Classic-script globals preserve the shared runtime contract. */
    const mobileControlsPanelPortalState = {
      homeParent: null,
      homeNextSibling: null,
      mounted: false
    };

    let mobileControlsActive = false;
    let tabletControlsOpen = false;
    let intelligentMobileSessionActive = false;
    let intelligentMobilePreviousHudPreview = false;
    let intelligentMobileRequestedFullscreen = false;
    let intelligentMobileAutoEntering = false;

    function setIntelligentMobileReturnVisible(show){
      const next = !!show;
      document.documentElement.classList.toggle("intelligent-mobile-active", next);
      if(el.intelligentMobileReturn){
        el.intelligentMobileReturn.setAttribute("aria-hidden", next ? "false" : "true");
      }
    }

    function enterIntelligentMobileFromGyroPreview(){
      if(!uiSettings || !isPhoneLandscapeLayout()) return;
      const alreadyActive = intelligentMobileSessionActive && isPhoneLandscapeLayout();
      if(!intelligentMobileSessionActive){
        intelligentMobilePreviousHudPreview = !!uiSettings.mobileHudPreview;
      }
      intelligentMobileSessionActive = true;
      setIntelligentMobileReturnVisible(true);
      uiSettings.mobileHudPreview = true;
      if(el.mobileHudPreviewToggle) el.mobileHudPreviewToggle.checked = true;
      saveSettings();
      applySettingsToUI();
      if(!alreadyActive){
        showToast(t("intelligentMobileEnteredToast"), "info");
      }
      if(!alreadyActive && !isDocumentFullscreen()){
        requestDocumentFullscreen().then((ok)=>{
          intelligentMobileRequestedFullscreen = !!ok;
        });
      }
    }

    function exitIntelligentMobile(){
      if(!uiSettings) return;
      const shouldRestore = intelligentMobileSessionActive;
      intelligentMobileSessionActive = false;
      setIntelligentMobileReturnVisible(false);
      if(shouldRestore){
        uiSettings.mobileHudPreview = !!intelligentMobilePreviousHudPreview;
      }else{
        uiSettings.mobileHudPreview = false;
      }
      if(el.mobileHudPreviewToggle) el.mobileHudPreviewToggle.checked = !!uiSettings.mobileHudPreview;
      saveSettings();
      applySettingsToUI();
      if(intelligentMobileRequestedFullscreen && isDocumentFullscreen()){
        exitDocumentFullscreen();
      }
      intelligentMobileRequestedFullscreen = false;
    }

    function getFullscreenElement(){
      return document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement || null;
    }

    function isDocumentFullscreen(){
      return !!getFullscreenElement();
    }

    // Resolves to whether the browser did it. Older browsers answer without a promise, and some have no full screen at all.
    function callFullscreen(owner, fn){
      if(typeof fn !== "function") return Promise.resolve(false);
      try{
        const ret = fn.call(owner);
        return ret && typeof ret.then === "function"
          ? ret.then(()=>true).catch(()=>false)
          : Promise.resolve(true);
      }catch(_err){
        return Promise.resolve(false);
      }
    }

    function requestDocumentFullscreen(){
      const root = document.documentElement;
      return callFullscreen(root, root && (root.requestFullscreen || root.webkitRequestFullscreen || root.msRequestFullscreen));
    }

    function exitDocumentFullscreen(){
      return callFullscreen(document, document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen);
    }

    function isMobileImmersiveEnabled(){
      return !!(uiSettings && uiSettings.mobileImmersive);
    }

    function shouldUseMobileImmersive(){
      if(!isMobileImmersiveEnabled()) return false;
      return document.documentElement.classList.contains("phone-landscape-layout");
    }

    function applyMobileImmersiveMode(fromUserGesture){
      if(shouldUseMobileImmersive()){
        if(!isDocumentFullscreen() && fromUserGesture){
          requestDocumentFullscreen();
        }
        return;
      }
      if(isDocumentFullscreen()){
        exitDocumentFullscreen();
      }
    }

    function syncMobileImmersiveToggleState(){
      if(!uiSettings || !el.mobileFullscreenToggle) return;
      if(uiSettings.mobileImmersive && !isDocumentFullscreen()){
        uiSettings.mobileImmersive = false;
        saveSettings();
      }
      el.mobileFullscreenToggle.checked = !!uiSettings.mobileImmersive;
    }

    function moveMobileControlsPanelToBody(){
      moveToPortal(mobileControlsPanelPortalState, el.mobileControlsPanel, document.body);
    }

    function restoreMobileControlsPanelFromBody(){
      restoreFromPortal(mobileControlsPanelPortalState, el.mobileControlsPanel);
    }

    function isMobileLauncherPanelVisible(){
      return !!(el.mobileControlsPanel && el.mobileControlsPanel.classList.contains("is-launcher-view"));
    }

    function isMobileMissionPanelVisible(){
      return !!(el.mobileControlsPanel && el.mobileControlsPanel.classList.contains("is-mission-view"));
    }

    function isMobileInspectionPanelVisible(){
      return !!(el.mobileControlsPanel && el.mobileControlsPanel.classList.contains("is-inspection-view"));
    }

    function isMobileServoPanelVisible(){
      return !!(el.mobileControlsPanel && el.mobileControlsPanel.classList.contains("is-servo-view"));
    }

    function setMobileLauncherPanelVisible(show){
      if(!el.mobileControlsPanel) return;
      const next = !!show;
      if(next){
        setMobileMissionPanelVisible(false);
        setMobileInspectionPanelVisible(false);
        setMobileServoPanelVisible(false);
      }
      el.mobileControlsPanel.classList.toggle("is-launcher-view", next);
      if(el.mobileLauncherPanel){
        el.mobileLauncherPanel.setAttribute("aria-hidden", next ? "false" : "true");
      }
      syncControlsPanelTitle();
      updateNavActionState();
    }

    function setMobileMissionPanelVisible(show){
      if(!el.mobileControlsPanel) return;
      if(show && isFlightModeUi()) return;
      const next = !!show;
      if(next){
        setMobileLauncherPanelVisible(false);
        setMobileInspectionPanelVisible(false);
        setMobileServoPanelVisible(false);
        setOverlayVisible(el.missionOverlay, false);
        resetMissionToPresetList();
      }
      el.mobileControlsPanel.classList.toggle("is-mission-view", next);
      if(el.mobileMissionPanel){
        el.mobileMissionPanel.setAttribute("aria-hidden", next ? "false" : "true");
      }
      syncControlsPanelTitle();
      updateNavActionState();
    }

    function setMobileInspectionPanelVisible(show){
      if(!el.mobileControlsPanel) return;
      const next = !!show;
      if(next){
        setMobileLauncherPanelVisible(false);
        setMobileMissionPanelVisible(false);
        setMobileServoPanelVisible(false);
        setOverlayVisible(el.inspectionOverlay, false);
      }
      el.mobileControlsPanel.classList.toggle("is-inspection-view", next);
      if(el.mobileInspectionPanel){
        el.mobileInspectionPanel.setAttribute("aria-hidden", next ? "false" : "true");
      }
      syncControlsPanelTitle();
      updateNavActionState();
    }

    function setMobileServoPanelVisible(show){
      if(!el.mobileControlsPanel) return;
      const next = !!show;
      if(next){
        setMobileLauncherPanelVisible(false);
        setMobileMissionPanelVisible(false);
        setMobileInspectionPanelVisible(false);
        setOverlayVisible(el.hardwareServoOverlay, false);
        if(el.hardwareServoDialog && el.mobileServoPanelMount){
          mountDialogToPanel(el.hardwareServoDialog, el.mobileServoPanelMount, servoDialogDockState);
        }
      }else if(el.hardwareServoDialog && el.mobileServoPanelMount && el.hardwareServoDialog.parentNode === el.mobileServoPanelMount){
        restoreDialogFromPanel(el.hardwareServoDialog, servoDialogDockState);
      }
      el.mobileControlsPanel.classList.toggle("is-servo-view", next);
      if(el.mobileServoPanel){
        el.mobileServoPanel.setAttribute("aria-hidden", next ? "false" : "true");
      }
      syncControlsPanelTitle();
      updateNavActionState();
      if(next){
        fetchServoInfo();
      }
    }

    // A phone starts without the control card.
    function stowMobileControls(){
      if(!isMobileLayout()) return;
      hideControlsModal();
      if(el.controlsCard) el.controlsCard.classList.add(CONTROLS_MOBILE_CLASS);
      if(el.controlsOverlay) el.controlsOverlay.classList.add("hidden");
    }

    function applyTabletControlsLayout(){
      if(!el.controlsCard) return;
      const active = isTabletControlsLayout();
      const wasActive = document.documentElement.classList.contains("tablet-controls-layout");
      document.documentElement.classList.toggle("tablet-controls-layout", active);
      document.documentElement.classList.toggle("tablet-controls-open", active && tabletControlsOpen);
      if(!active){
        tabletControlsOpen = false;
        el.controlsCard.classList.remove("tablet-collapsed");
        el.controlsCard.setAttribute("aria-expanded", "true");
        document.documentElement.classList.remove("tablet-controls-open");
        // A window on a computer can pass the tablet widths as well: there is no tablet panel to close, and a replay goes on.
        if(wasActive) resetControlsModesOnClose();
        setTimeout(()=>{
          refreshChartLayout();
          redrawCharts();
        }, 0);
        updateControlAccessUI(currentSt);
        updateNavActionState();
        return;
      }
      el.controlsCard.classList.toggle("tablet-collapsed", !tabletControlsOpen);
      el.controlsCard.setAttribute("aria-expanded", tabletControlsOpen ? "true" : "false");
      setTimeout(()=>{
        refreshChartLayout();
        redrawCharts();
      }, 0);
      updateControlAccessUI(currentSt);
      updateNavActionState();
    }

    function showTabletControlsPanel(){
      if(!isTabletControlsLayout()) return;
      closeIgnitionModals();
      tabletControlsOpen = true;
      applyTabletControlsLayout();
    }

    function hideTabletControlsPanel(){
      if(!isTabletControlsLayout()) return;
      tabletControlsOpen = false;
      resetControlsModesOnClose();
      applyTabletControlsLayout();
    }

    function applyPhoneLandscapeLayout(){
      const active = isForcedMobileHudPreview() || (PHONE_LANDSCAPE_MEDIA.matches && isTouchCapableDevice());
      const wasActive = document.documentElement.classList.contains("phone-landscape-layout");
      document.documentElement.classList.toggle("phone-landscape-layout", active);
      if(active && !wasActive){
        setMissionPanelVisible(false);
        setInspectionPanelVisible(false);
        setMobileServoPanelVisible(false);
      }
      if(active){

        moveMobileControlsPanelToBody();
        if(!intelligentMobileSessionActive && !intelligentMobileAutoEntering){
          intelligentMobileAutoEntering = true;
          requestAnimationFrame(()=>{
            intelligentMobileAutoEntering = false;
            if(isPhoneLandscapeLayout() && isMobileLayout()){
              enterIntelligentMobileFromGyroPreview();
            }
          });
        }else if(intelligentMobileSessionActive){
          setIntelligentMobileReturnVisible(true);
        }
      }else{
        if(intelligentMobileSessionActive){
          exitIntelligentMobile();
        }else{
          setIntelligentMobileReturnVisible(false);
        }
        setMobileLauncherPanelVisible(false);
        setMobileMissionPanelVisible(false);
        setMobileInspectionPanelVisible(false);
        setMobileServoPanelVisible(false);

        restoreMobileControlsPanelFromBody();
      }
      if(active && isGyroViewportExpanded()){
        setGyroViewportExpanded(false);
      }
      if(wasActive !== active){
        setTimeout(()=>{
          resizeGyroGl();
          if(gyroGl){
            renderGyroGl();
          }
          renderGyroPreview();
          renderNavBallPreview(gyroPitchDeg, gyroYawDeg, gyroRollDeg);
          scheduleStatusMapRefresh();
          refreshChartLayout();
          redrawCharts();
          syncExpandedHud();
        }, 0);
      }else if(active){
        setTimeout(()=>{
          scheduleStatusMapRefresh();
          syncExpandedHud();
        }, 0);
      }
      updateNavActionState();
      applyMobileImmersiveMode(false);
      syncControlsToggleButtonsForSettings();
      syncStatusMapInteractionMode();
      syncWelcomeConnectScreen();
      if(!active && !isMobileLayout()){
        hideMobileControlsPanel();
      }
    }

    function showMobileControlsPanel(){
      if(!el.mobileControlsPanel || mobileControlsActive) return;
      closeIgnitionModals();
      updateMobileControlPills();
      syncMobileControlButtons();
      updateMobileSequenceStatusLabel(sequenceActive, currentSt, lockoutLatched);
      setMobileLauncherPanelVisible(false);
      setMobileMissionPanelVisible(false);
      setMobileInspectionPanelVisible(false);
      setMobileServoPanelVisible(false);
      mobileControlsActive = true;
      el.mobileControlsPanel.classList.add("is-open");
      el.mobileControlsPanel.setAttribute("aria-hidden","false");
      document.documentElement.classList.add("mobile-controls-active");
    }

    function hideMobileControlsPanel(){
      if(!el.mobileControlsPanel || !mobileControlsActive) return;
      setMobileLauncherPanelVisible(false);
      setMobileMissionPanelVisible(false);
      setMobileInspectionPanelVisible(false);
      setMobileServoPanelVisible(false);
      mobileControlsActive = false;
      el.mobileControlsPanel.classList.remove("is-open");
      el.mobileControlsPanel.setAttribute("aria-hidden","true");
      document.documentElement.classList.remove("mobile-controls-active");
    }

    function updateMobileControlPills(){
      if(!el.mobileControlsPanel) return;
      const setMobileQuickIconTone = (type, toneClass)=>{
        if(!el.mobileControlButtonMap) return;
        const btn = el.mobileControlButtonMap[type];
        if(!btn || !btn.querySelector) return;
        const icon = btn.querySelector(".mobile-quick-icon");
        if(!icon) return;
        icon.classList.remove("tone-green", "tone-red", "tone-gray", "tone-blue");
        if(toneClass) icon.classList.add(toneClass);
      };
      const setMobileQuickPillTone = (node, tone)=>{
        if(!node) return;
        node.classList.remove("pill-green", "pill-red", "pill-gray");
        node.classList.add("mobile-quick-state", "pill");
        if(tone) node.classList.add(tone);
      };
      const serialPill = el.mobileControlPills ? el.mobileControlPills.serial : null;
      if(serialPill){
        const mode = getConnectTransportMode();
        const serialLabel = (mode === "wifi")
          ? t("modeWifi")
          : (serialConnected ? t("serialConnected") : t("serialDisconnected"));
        serialPill.textContent = serialLabel;
        if(mode === "wifi"){
          setMobileQuickPillTone(serialPill, "pill-gray");
          setMobileQuickIconTone("serial", "tone-blue");
        }else{
          setMobileQuickPillTone(serialPill, serialConnected ? "pill-green" : "pill-red");
          setMobileQuickIconTone("serial", serialConnected ? "tone-green" : "tone-red");
        }
      }
      const safetyPill = el.mobileControlPills ? el.mobileControlPills.safety : null;
      if(safetyPill){
        const safetyOn = el.safeModeToggle ? el.safeModeToggle.checked : safetyModeEnabled;
        safetyPill.textContent = safetyOn ? "ON" : "OFF";
        setMobileQuickPillTone(safetyPill, safetyOn ? "pill-green" : "pill-gray");
        setMobileQuickIconTone("safety", safetyOn ? "tone-green" : "tone-gray");
      }
      const inspectionPill = el.mobileControlPills ? el.mobileControlPills.inspection : null;
      if(inspectionPill){
        let tone = "pill-gray";
        let label = t("inspectionWait");
        if(inspectionState === "passed"){
          tone = "pill-green";
          label = t("inspectionOk");
        }else if(inspectionState === "failed"){
          tone = "pill-red";
          label = t("inspectionNeed");
        }else if(inspectionRunning){
          label = t("inspectionRunningLabel");
        }
        inspectionPill.textContent = label;
        setMobileQuickPillTone(inspectionPill, tone);
        setMobileQuickIconTone("inspection", tone === "pill-green" ? "tone-green" : (tone === "pill-red" ? "tone-red" : "tone-gray"));
      }
    }

    function setMobileControlButtonState(type, disabled){
      if(!el.mobileControlButtonMap) return;
      const btn = el.mobileControlButtonMap[type];
      if(!btn) return;
      btn.disabled = !!disabled;
      btn.classList.toggle("disabled", !!disabled);
      btn.setAttribute("aria-disabled", disabled ? "true" : "false");
    }

    function syncMobileControlButtons(){
      if(!el.mobileControlButtonMap) return;
      const sequenceDisabled = !!(el.igniteBtn && el.igniteBtn.disabled);
      const mobileSequenceBlocked = !!(isReplayDataSourceActive || lockoutLatched || sequenceActive || isFirmwareSequenceRunningState(currentSt) || localTplusActive || userWaitingLocal || inspectionRunning || safetyModeEnabled);
      const inspectionDisabled = !!(inspectionRunning || isReplayDataSourceActive);
      setMobileControlButtonState("sequence", sequenceDisabled);
      setMobileControlButtonState("inspection", inspectionDisabled);
      if(el.mobileSequenceWideBtn){
        el.mobileSequenceWideBtn.disabled = mobileSequenceBlocked;
        el.mobileSequenceWideBtn.classList.toggle("disabled", mobileSequenceBlocked);
        el.mobileSequenceWideBtn.setAttribute("aria-disabled", mobileSequenceBlocked ? "true" : "false");
      }
      syncMobileSequencePrimaryLabels();
    }

    function updateMobileArmLockWideButton(){
      const inFlightMode = isFlightModeUi();
      if(el.mobileArmLockWideBtn){
        const hasArmLockToggle = !!el.armLockToggle;
        const active = !!(inFlightMode && hasArmLockToggle && el.armLockToggle.checked);
        const visible = inFlightMode && hasArmLockToggle;
        el.mobileArmLockWideBtn.classList.toggle("hidden", !visible);
        const disabled = !visible;
        el.mobileArmLockWideBtn.disabled = disabled;
        el.mobileArmLockWideBtn.classList.toggle("disabled", disabled);
        el.mobileArmLockWideBtn.classList.toggle("is-active", active);
        el.mobileArmLockWideBtn.setAttribute("aria-hidden", visible ? "false" : "true");
        el.mobileArmLockWideBtn.setAttribute("aria-disabled", disabled ? "true" : "false");
        el.mobileArmLockWideBtn.title = visible
          ? (active ? "ARM ON LOCK 켜짐 (터치하면 해제)" : "ARM ON LOCK 해제 (스위치 따름)")
          : "Flight 모드에서만 사용 가능합니다.";
      }
      if(el.mobileMissionWideBtn){
        const missionVisible = !inFlightMode;
        el.mobileMissionWideBtn.classList.toggle("hidden", !missionVisible);
        el.mobileMissionWideBtn.disabled = !missionVisible;
        el.mobileMissionWideBtn.classList.toggle("disabled", !missionVisible);
        el.mobileMissionWideBtn.setAttribute("aria-hidden", missionVisible ? "false" : "true");
        el.mobileMissionWideBtn.setAttribute("aria-disabled", missionVisible ? "false" : "true");
        el.mobileMissionWideBtn.title = missionVisible ? "" : "Flight 모드에서는 미션 프로필을 사용할 수 없습니다.";
      }
      updateMobileDashboardSafetyArmState();
    }

    function updateMobileDashboardSafetyArmState(){
      const safetyBtn = document.getElementById("mobileSafetyModeBtn");
      const armBtn = document.getElementById("mobileArmUnlockBtn");
      const safetyOn = !!(el.safeModeToggle && el.safeModeToggle.checked);
      const armLocked = !!(el.armLockToggle && el.armLockToggle.checked);
      if(safetyBtn){
        safetyBtn.classList.toggle("is-active", safetyOn);
        safetyBtn.setAttribute("aria-pressed", safetyOn ? "true" : "false");
      }
      if(armBtn){
        armBtn.classList.toggle("is-locked", armLocked);
        armBtn.setAttribute("aria-pressed", armLocked ? "true" : "false");
        armBtn.setAttribute("aria-label", armLocked ? "ARM 잠김, 누르면 해제" : "ARM 해제");
        const label = armBtn.querySelector(".mobile-device-control-label");
        if(label) label.textContent = armLocked ? "ARM 잠김" : "ARM 해제";
      }
    }

    async function startSequenceFromMobileCard(){
      if(sequenceActive || isFirmwareSequenceRunningState(currentSt) || localTplusActive){
        return;
      }
      const launchGuard = getLaunchGuard();
      if(launchGuard.blocked){
        showLaunchGuardToast(launchGuard);
        setButtonsFromState(currentSt, lockoutLatched, sequenceActive);
        return;
      }
      if(lockoutLatched){
        showToast(t("lockoutNoControl"), "error");
        return;
      }
      if(!connOk && !simEnabled){
        showToast(t("inspectionOpenToast"), "notice");
        return;
      }
      if(!isControlUnlocked()){
        const passed = await runInspectionSequence();
        if(!passed) return;
        setButtonsFromState(currentSt, lockoutLatched, sequenceActive);
        return;
      }
      setButtonsFromState(currentSt, lockoutLatched, sequenceActive);
      if(el.igniteBtn && !el.igniteBtn.disabled){
        el.igniteBtn.click();
      }else if(currentSt === 0){
        showConfirm();
      }
    }

    async function pauseSequenceFromMobileCard(){
      if(lockoutLatched) return;
      if(currentSt === 2 || currentSt === 3 || localTplusActive){
        showToast("이륙 후에는 일시정지할 수 없습니다\n멈추려면 중단을 누르세요.", "notice");
        return;
      }
      const cdMs = getCountdownDurationMs();
      const wasWaiting = userWaitingLocal;
      userWaitingLocal = true;
      const result = await sendCommand({http:"/precount?uw=1&cd="+cdMs, ser:"PRECOUNT 1 "+cdMs}, false);
      if(result && result.ok){
        showToast(t("pauseRequestedToast"), "info", {key:"mobile-sequence-pause"});
        return;
      }
      // The countdown may still run, so the screen must not show it as waiting.
      if(!wasWaiting) userWaitingLocal = false;
      setButtonsFromState(currentSt, lockoutLatched, sequenceActive);
      addLogLine(t("pauseFailedLog"), "ERR");
      if(!wasRefusalExplained(result)) showToast(t("pauseFailedToast"), "error", {key:"mobile-sequence-pause", duration:7000});
    }

    function stopSequenceFromMobileCard(){
      if(el.abortBtn && !el.abortBtn.disabled){
        el.abortBtn.click();
        return;
      }
      if(sequenceActive || isFirmwareSequenceRunningState(currentSt) || localTplusActive || userWaitingLocal){
        lastAbortReason = "user";
        requestSequenceAbort();
        hideConfirm();
        return;
      }
      showToast("진행 중인 시퀀스가 없습니다", "notice", {key:"mobile-sequence-stop-idle"});
    }

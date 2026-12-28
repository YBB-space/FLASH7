/* Shared look of desktop modals: one place and one shape, the split-screen card's. Styles: ui/desktop/side-modals.css. */
// Full-page tools and progress veils keep their own layout; every other modal becomes a left card.
const FULL_PAGE_OVERLAYS=new Set(["missionOverlay","replayDataPickerOverlay","replaySeekOverlay","intelligentMobileReturn"]);
const SIDE_MODAL_ICON_PATHS=Object.freeze({
  power:"M12 3v8M7 6.2a8 8 0 1 0 10 0",
  servo:"M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 12l3.8-3.8M12 3.5V6",
  flame:"M12 3c.6 3.4 5.5 5.6 5.5 10.8a5.5 5.5 0 0 1-11 0c0-2.2 1-3.7 2.2-4.9.3 1.5 1 2.3 1.9 2.7C10.3 8.5 10.5 5.5 12 3z",
  storage:"M6 3h8.5L19 7.5V19a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a1 1 0 0 1 1-1zM9 7v3M12.5 7v3",
  download:"M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14",
  trash:"M5 7h14M9.5 7V4.5h5V7M7 7l1 13h8l1-13",
  target:"M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 3v4M12 17v4M3 12h4M17 12h4",
  temp:"M9 13.8V5.5a3 3 0 0 1 6 0v8.3a4.5 4.5 0 1 1-6 0zM12 9v8",
  chart:"M4 4.5V19.5H20M8 15l3.5-4 3 2.5L19 8",
  pin:"M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11zM12 7.7a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6z",
  chip:"M7 7h10v10H7zM10 4v3M14 4v3M10 17v3M14 17v3M4 10h3M4 14h3M17 10h3M17 14h3",
  link:"M2.5 9.2a13.5 13.5 0 0 1 19 0M5.8 12.7a8.8 8.8 0 0 1 12.4 0M9 16.1a4.2 4.2 0 0 1 6 0M12 19.5v.1",
  usb:"M12 20.5V4.5M9.5 7L12 4.2 14.5 7M12 16l4.5-3v-3M12 14l-4.5-2.5V9",
  sliders:"M4 7h8M18 7h2M15 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM4 17h2M12 17h8M9 14a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  report:"M6.5 3.5H14l4 4v13H6.5zM14 3.5v4h4M9.5 12h5M9.5 16h5",
  warn:"M12 4 2.8 19.5h18.4zM12 10v4.5M12 17v.1",
  lock:"M5 10.5h14V21H5zM8 10.5V7.3a4 4 0 0 1 8 0v3.2",
  flag:"M6 21V4h12l-2.5 4L18 12H6",
  launcher:"M5 20.5h14M12 20.5V5M8 9l4-4.5L16 9",
  list:"M4 6.5 5.5 8 8 5M4 12.5 5.5 14 8 11M11.5 7H20M11.5 13H20M11.5 19H20M4.5 19H7",
  screen:"M3.5 5h17v11.5h-17zM9 20h6",
  scale:"M12 4v16M7 20h10M5 8h14M5 8l-2.5 5.5h5zM19 8l-2.5 5.5h5z",
  battery:"M4.5 7.5h12a2.5 2.5 0 0 1 2.5 2.5v4a2.5 2.5 0 0 1-2.5 2.5h-12A2.5 2.5 0 0 1 2 14v-4a2.5 2.5 0 0 1 2.5-2.5zM22 10.5v3M6 11v2",
  info:"M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 7.8v.1"
});
const SIDE_MODAL_ICONS=Object.freeze({
  rebootConfirmOverlay:"power",hardwareServoOverlay:"servo",pyroControlOverlay:"flame",pyroConfirmOverlay:"flame",confirmOverlay:"flame",forceOverlay:"flame",
  dataListOverlay:"storage",dataResetConfirmOverlay:"trash",dataDownloadConfirmOverlay:"download",storageDownloadProgressOverlay:"download",
  gyroZeroOverlay:"target",intelligentCalibrationOverlay:"target",loadcellOverlay:"scale",chipTempOverlay:"temp",perfOverlay:"chart",gpsHelpOverlay:"pin",
  firmwareUpdateOverlay:"chip",flashLinkIdentityResetOverlay:"chip",flashLinkRoleConfigOverlay:"link",flashLinkStage2MismatchOverlay:"link",
  connectMethodOverlay:"link",wifiConnectOverlay:"link",wsAlertOverlay:"link",connectionGuideOverlay:"link",disconnectOverlay:"link",serialConnectOverlay:"usb",
  settingsOverlay:"sliders",flashLinkReportOverlay:"report",exportLeaveOverlay:"report",replayLegacyProtocolOverlay:"report",noMotorOverlay:"report",
  missionForceOverlay:"flag",missionStandbyReviewOverlay:"flag",missionRequiredOverlay:"flag",lockoutOverlay:"lock",daqValveUnlockOverlay:"lock",
  missionArmRiskOverlay:"warn",brownoutWarningOverlay:"warn",stage2EarlyApogeeOverlay:"warn",flightLoggingGuardOverlay:"warn",inspectionWarnOverlay:"warn",
  launcherOverlay:"launcher",launcherAutoOverlay:"launcher",inspectionOverlay:"list",sequenceInfoOverlay:"list",mobileChartPickerOverlay:"chart",
  replayLinkStatusOverlay:"chart",replayHudLiveOverlay:"screen",agentHelpOverlay:"info",agentIssueOverlay:"info"
});
// The icon sits to the left of the title, like the split-screen card's.
function setSideModalIcon(card,id){
  if(!card) return;
  let icon=card.querySelector(":scope > .side-modal-icon");
  if(!icon){
    icon=document.createElementNS("http://www.w3.org/2000/svg","svg");
    icon.setAttribute("viewBox","0 0 24 24");icon.setAttribute("class","side-modal-icon");icon.setAttribute("aria-hidden","true");
    icon.append(document.createElementNS("http://www.w3.org/2000/svg","path"));card.append(icon);
  }
  icon.firstElementChild.setAttribute("d",SIDE_MODAL_ICON_PATHS[SIDE_MODAL_ICONS[id] || id] || SIDE_MODAL_ICON_PATHS.info);
}
function setSideModal(node,on){
  const side=on && !FULL_PAGE_OVERLAYS.has(node.id);
  node.classList.toggle("side-modal",side);
  if(side) setSideModalIcon(node.firstElementChild,node.id);
}

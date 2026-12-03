// Chromium's stand-in microphone (see rig.js) is called "Fake Default Audio
// Input". Show it without a name, so the system panel's audio input reads
// "System default", as it does for someone who hasn't picked one.
(() => {
  const devices = navigator.mediaDevices;
  if (typeof devices?.enumerateDevices !== "function") return;
  const enumerate = devices.enumerateDevices.bind(devices);
  devices.enumerateDevices = async () =>
    (await enumerate()).map((device) =>
      device.kind === "audioinput"
        ? { deviceId: device.deviceId, groupId: device.groupId, kind: device.kind, label: "" }
        : device,
    );
})();

// Settings window: edits are applied immediately through the desktop API and
// the page re-renders from the state pushed back by the main process.
(() => {
  const api = window.hydractrlDesktop;
  const $ = (id) => document.getElementById(id);

  const els = {
    version: $("version"),
    saved: $("saved"),
    dot: $("status-dot"),
    statusTitle: $("status-title"),
    statusDetail: $("status-detail"),
    statusError: $("status-error"),
    toggle: $("toggle"),
    restart: $("restart"),
    name: $("name"),
    preset: $("preset"),
    width: $("width"),
    height: $("height"),
    frameRate: $("frameRate"),
    outputWindow: $("outputWindow"),
    matchDisplay: $("match-display"),
    outputWindowWarning: $("output-window-warning"),
    includeAlpha: $("includeAlpha"),
    autoStart: $("autoStart"),
    serverUrl: $("server-url"),
    outputUrl: $("output-url"),
    copyUrl: $("copy-url"),
    openOutput: $("open-output"),
    allowNetwork: $("allowNetwork"),
    remoteEnabled: $("remoteEnabled"),
    remotePort: $("remotePort"),
    remoteNetwork: $("remoteNetwork"),
    remoteDot: $("remote-dot"),
    remoteTitle: $("remote-title"),
    remoteAddress: $("remote-address"),
    remoteOthers: $("remote-others"),
    remoteWarning: $("remote-warning"),
    mediaFolder: $("media-folder"),
    showMedia: $("show-media"),
    chooseMedia: $("choose-media"),
    defaultMedia: $("default-media"),
    mediaWarning: $("media-warning"),
    dropped: $("dropped"),
    serverMode: $("server-mode"),
    logPath: $("log-path"),
    openLogs: $("open-logs"),
  };

  let state = null;
  let savedTimer = null;
  // The last media folder action that failed, until the next one
  let mediaError = null;

  function isEditing(element) {
    return document.activeElement === element;
  }

  function flashSaved() {
    els.saved.classList.add("visible");
    if (savedTimer) clearTimeout(savedTimer);
    savedTimer = setTimeout(() => els.saved.classList.remove("visible"), 1200);
  }

  async function update(partial) {
    try {
      await api.updateSettings(partial);
      flashSaved();
    } catch (error) {
      console.error("settings update failed", error);
    }
  }

  function fillSelect(select, options, current) {
    const values = options.map((option) => String(option.value));
    if (values.join("|") !== select.dataset.values) {
      select.innerHTML = "";
      for (const option of options) {
        const element = document.createElement("option");
        element.value = String(option.value);
        element.textContent = option.label;
        select.appendChild(element);
      }
      select.dataset.values = values.join("|");
    }
    select.value = String(current);
  }

  function describeStatus(output) {
    if (!output.available) {
      return {
        tone: "unavailable",
        title: "Output unavailable",
        detail: "",
        error: output.unavailableReason || "Texture sharing is not available on this system.",
        toggleLabel: "Start Output",
        toggleEnabled: false,
        danger: false,
      };
    }
    const size = `${output.width}×${output.height}`;
    switch (output.state) {
      case "running":
        return {
          tone: "running",
          title: `${output.protocol} output running`,
          detail: `${output.name} · ${size} · ${output.fps === null ? "–" : output.fps} fps`,
          error: output.error,
          toggleLabel: "Stop Output",
          toggleEnabled: true,
          danger: true,
        };
      case "starting":
        return {
          tone: "starting",
          title: `Starting ${output.protocol} output…`,
          detail: `${output.name} · ${size}`,
          error: null,
          toggleLabel: "Starting…",
          toggleEnabled: false,
          danger: false,
        };
      case "error":
        return {
          tone: "error",
          title: `${output.protocol} output failed`,
          detail: "",
          error: output.error || "Unknown error",
          toggleLabel: "Start Output",
          toggleEnabled: true,
          danger: false,
        };
      default:
        return {
          tone: "stopped",
          title: `${output.protocol} output stopped`,
          detail: "",
          error: null,
          toggleLabel: "Start Output",
          toggleEnabled: true,
          danger: false,
        };
    }
  }

  /** The display the output window should fill: by id, else by a name only one display has. */
  function chosenDisplay(displays, chosen) {
    const byId = chosen.displayId && displays.find((display) => display.id === chosen.displayId);
    if (byId) return byId;
    const byName = chosen.displayName
      ? displays.filter((display) => display.label === chosen.displayName)
      : [];
    return byName.length === 1 ? byName[0] : null;
  }

  function renderOutputWindow(settings, displays, available) {
    const chosen = settings.outputWindow;
    const target = chosen.mode === "fullscreen" ? chosenDisplay(displays, chosen) : null;
    const options = [
      { value: "off", label: "Off" },
      { value: "windowed", label: "In a window" },
      ...displays.map((display) => ({
        value: `display:${display.id}`,
        label:
          `Fullscreen on ${display.name} (${display.width}×${display.height})` +
          (display.interface ? ", over the interface" : ""),
      })),
    ];
    let current = chosen.mode;
    if (chosen.mode === "fullscreen") {
      if (target) {
        current = `display:${target.id}`;
      } else {
        current = "missing";
        options.push({
          value: "missing",
          label: `Fullscreen on ${chosen.displayName || "a display"} (not connected)`,
        });
      }
    }
    if (!isEditing(els.outputWindow)) fillSelect(els.outputWindow, options, current);
    els.outputWindow.disabled = !available;

    els.matchDisplay.hidden = !target;
    if (target) {
      const matches =
        target.width === settings.output.width && target.height === settings.output.height;
      els.matchDisplay.textContent = matches
        ? "Resolution matches"
        : `Match resolution (${target.width}×${target.height})`;
      els.matchDisplay.disabled = matches || !available;
    }

    const warning =
      chosen.mode === "fullscreen" && !target && available
        ? `${chosen.displayName || "That display"} isn't connected. The output window shows in a window until it is.`
        : "";
    els.outputWindowWarning.textContent = warning;
    els.outputWindowWarning.hidden = !warning;
  }

  function render(next) {
    state = next;
    const { output, settings, server, app, presets, frameRates } = state;
    els.version.textContent = `v${app.version}`;

    const status = describeStatus(output);
    els.dot.dataset.tone = status.tone;
    els.statusTitle.textContent = status.title;
    els.statusDetail.textContent = status.detail;
    els.statusError.textContent = status.error || "";
    els.statusError.hidden = !status.error;
    els.toggle.textContent = status.toggleLabel;
    els.toggle.disabled = !status.toggleEnabled;
    els.toggle.classList.toggle("danger", status.danger);
    els.restart.disabled = output.state !== "running";

    if (!isEditing(els.name)) els.name.value = settings.output.name;
    const presetOptions = presets.map((preset) => ({
      value: `${preset.width}x${preset.height}`,
      label: `${preset.label} (${preset.width}×${preset.height})`,
    }));
    presetOptions.push({ value: "custom", label: "Custom" });
    const currentPreset = presets.find(
      (preset) =>
        preset.width === settings.output.width && preset.height === settings.output.height,
    );
    if (!isEditing(els.preset)) {
      fillSelect(
        els.preset,
        presetOptions,
        currentPreset ? `${currentPreset.width}x${currentPreset.height}` : "custom",
      );
    }
    if (!isEditing(els.width)) els.width.value = settings.output.width;
    if (!isEditing(els.height)) els.height.value = settings.output.height;

    const rateOptions = frameRates.map((rate) => ({ value: rate, label: `${rate} fps` }));
    if (!frameRates.includes(settings.output.frameRate)) {
      rateOptions.push({
        value: settings.output.frameRate,
        label: `${settings.output.frameRate} fps (custom)`,
      });
    }
    if (!isEditing(els.frameRate))
      fillSelect(els.frameRate, rateOptions, settings.output.frameRate);

    renderOutputWindow(settings, state.displays || [], output.available);
    els.includeAlpha.checked = settings.output.includeAlpha;
    els.autoStart.checked = settings.output.autoStart;
    for (const element of [
      els.name,
      els.preset,
      els.width,
      els.height,
      els.frameRate,
      els.includeAlpha,
      els.autoStart,
    ]) {
      element.disabled = !output.available;
    }

    const url = server.url || "";
    els.serverUrl.textContent = url || "not running";
    els.outputUrl.textContent = url ? `${url}/output` : "–";
    els.copyUrl.disabled = !url;
    els.openOutput.disabled = !url;
    els.allowNetwork.checked = settings.server.allowNetwork;

    renderRemote(state.remote, server);
    renderMedia(state.media);

    els.dropped.textContent =
      String(output.droppedFrames || 0) +
      (output.lastDropReason ? ` (${output.lastDropReason})` : "");
    els.serverMode.textContent = describeServer(server);
    els.logPath.textContent = shortenPath(app.logPath);
    els.logPath.title = app.logPath;
  }

  /**
   * The remote-control port in words: what the server says it does, and
   * while it says nothing, why. `reachable` is true when another device can
   * connect, which is when the address to enter there is worth showing.
   */
  function describeRemote(remote, server) {
    const { status } = remote;
    // A server started outside the app doesn't follow these settings
    const reason = remote.unavailableReason || "";
    if (remote.pending) {
      return { tone: "starting", title: "Checking…", warning: reason, reachable: false };
    }
    if (status) {
      if (status.websocket && status.osc) {
        const where = status.network ? "on this network" : "on this computer only";
        return {
          tone: "running",
          title: `Listening on port ${status.port}, ${where}`,
          warning: reason,
          reachable: status.network,
        };
      }
      let title = `Not listening on port ${status.port}`;
      if (status.osc) title = `OSC is listening on port ${status.port}, the WebSocket is not`;
      if (status.websocket) title = `The WebSocket is listening on port ${status.port}, OSC is not`;
      const failure =
        status.errors.length > 0
          ? status.errors.join("\n")
          : "The port could not be opened. Another program may be using it: try another port.";
      return {
        tone: "error",
        title,
        warning: reason ? `${failure}\n${reason}` : failure,
        reachable: status.network && (status.websocket || status.osc),
      };
    }
    if (!remote.available) {
      return {
        tone: "stopped",
        title: "Off on the server HYDRACTRL is using",
        warning: reason,
        reachable: false,
      };
    }
    if (!remote.enabled) return { tone: "stopped", title: "Off", warning: "", reachable: false };
    if (server.status === "ready") {
      return {
        tone: "error",
        title: "Not listening",
        warning: "The server didn't open the port. The log file has the details.",
        reachable: false,
      };
    }
    if (server.status === "failed" || server.status === "stopped") {
      return {
        tone: "error",
        title: "Not listening: the server isn't running",
        warning: "",
        reachable: false,
      };
    }
    return { tone: "starting", title: "Waiting for the server…", warning: "", reachable: false };
  }

  /** Set an element's text only when it changes, so a selection in it survives a render. */
  function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
  }

  function codeElement(text) {
    const element = document.createElement("code");
    element.textContent = text;
    return element;
  }

  /**
   * What to enter on another device: this computer's address on the network
   * and the port, for the programs the port answers. Rebuilt only when it
   * changes, so an address selected for copying stays selected.
   */
  function renderRemoteAddress(status, addresses) {
    const [address, ...others] = addresses;
    let programs = "oscseq or your OSC tool";
    if (!status.osc) programs = "oscseq";
    if (!status.websocket) programs = "your OSC tool";
    const key = `${programs}|${address || ""}|${status.port}`;
    if (els.remoteAddress.dataset.key !== key) {
      els.remoteAddress.dataset.key = key;
      if (address) {
        const port = document.createElement("span");
        port.className = "nowrap";
        port.append("port ", codeElement(String(status.port)));
        els.remoteAddress.replaceChildren(
          `In ${programs}, enter `,
          codeElement(address),
          " and ",
          port,
        );
      } else {
        els.remoteAddress.textContent =
          "This computer has no network address yet. Connect it to a network to reach it from another device.";
      }
    }
    setText(
      els.remoteOthers,
      others.length > 0 ? `This computer's other addresses: ${others.join(", ")}` : "",
    );
    els.remoteOthers.hidden = others.length === 0;
  }

  function renderRemote(remote, server) {
    if (!remote) return;
    els.remoteEnabled.checked = remote.enabled;
    if (!isEditing(els.remotePort)) els.remotePort.value = remote.port;
    els.remoteNetwork.checked = remote.allowNetwork;

    const described = describeRemote(remote, server);
    els.remoteDot.dataset.tone = described.tone;
    setText(els.remoteTitle, described.title);
    setText(els.remoteWarning, described.warning);
    els.remoteWarning.hidden = !described.warning;

    els.remoteAddress.hidden = !described.reachable;
    if (described.reachable) renderRemoteAddress(remote.status, remote.addresses || []);
    else els.remoteOthers.hidden = true;
  }

  function renderMedia(media) {
    if (!media) return;
    els.mediaFolder.textContent = shortenPath(media.folder);
    els.mediaFolder.title = media.folder;
    els.defaultMedia.disabled = media.isDefault;
    const warning = mediaError || media.unavailableReason;
    els.mediaWarning.textContent = warning || "";
    els.mediaWarning.hidden = !warning;
  }

  function mediaAction(action) {
    mediaError = null;
    action()
      .catch((error) => {
        mediaError = error.message || String(error);
      })
      .finally(() => renderMedia(state?.media));
  }

  /** Keep the tail of a long path readable: "…/HYDRACTRL/logs/file.log". */
  function shortenPath(path, keep = 3) {
    const parts = String(path)
      .split(/[\\/]+/)
      .filter(Boolean);
    if (parts.length <= keep) return path;
    const separator = path.includes("\\") ? "\\" : "/";
    return `…${separator}${parts.slice(-keep).join(separator)}`;
  }

  function describeServer(server) {
    switch (server.status) {
      case "ready":
        return server.mode === "attached"
          ? `using an existing server on port ${server.port}`
          : `running on port ${server.port}` + (server.pid ? ` (pid ${server.pid})` : "");
      case "failed":
        return `failed: ${server.error || "unknown error"}`;
      case "starting":
      case "probing":
        return "starting…";
      default:
        return server.status;
    }
  }

  function bind() {
    els.toggle.addEventListener("click", () => api.toggleOutput().catch(() => {}));
    els.restart.addEventListener("click", () => api.restartOutput().catch(() => {}));

    els.name.addEventListener("change", () => update({ output: { name: els.name.value } }));
    els.name.addEventListener("keydown", (event) => {
      if (event.key === "Enter") els.name.blur();
    });

    els.preset.addEventListener("change", () => {
      if (els.preset.value === "custom") {
        els.width.focus();
        els.width.select();
        return;
      }
      const [width, height] = els.preset.value.split("x").map(Number);
      update({ output: { width, height } });
    });
    for (const element of [els.width, els.height]) {
      element.addEventListener("change", () =>
        update({ output: { width: Number(els.width.value), height: Number(els.height.value) } }),
      );
      element.addEventListener("keydown", (event) => {
        if (event.key === "Enter") element.blur();
      });
    }
    els.frameRate.addEventListener("change", () =>
      update({ output: { frameRate: Number(els.frameRate.value) } }),
    );
    els.outputWindow.addEventListener("change", () => {
      const value = els.outputWindow.value;
      if (value === "off" || value === "windowed") {
        update({ outputWindow: { mode: value } });
        return;
      }
      const display = (state?.displays || []).find((d) => value === `display:${d.id}`);
      if (display) {
        update({
          outputWindow: { mode: "fullscreen", displayId: display.id, displayName: display.label },
        });
      }
    });
    els.matchDisplay.addEventListener("click", () => {
      const chosen = state?.settings.outputWindow;
      const target = chosen && chosenDisplay(state.displays || [], chosen);
      if (target) update({ output: { width: target.width, height: target.height } });
    });
    els.includeAlpha.addEventListener("change", () =>
      update({ output: { includeAlpha: els.includeAlpha.checked } }),
    );
    els.autoStart.addEventListener("change", () =>
      update({ output: { autoStart: els.autoStart.checked } }),
    );
    els.allowNetwork.addEventListener("change", () =>
      update({ server: { allowNetwork: els.allowNetwork.checked } }),
    );

    els.remoteEnabled.addEventListener("change", () =>
      update({ remote: { enabled: els.remoteEnabled.checked } }),
    );
    els.remotePort.addEventListener("change", () => {
      const port = Number.parseInt(els.remotePort.value, 10);
      if (Number.isFinite(port)) update({ remote: { port } });
      // An emptied field goes back to the port in the settings
      else if (state?.remote) els.remotePort.value = state.remote.port;
    });
    els.remotePort.addEventListener("keydown", (event) => {
      if (event.key === "Enter") els.remotePort.blur();
    });
    els.remoteNetwork.addEventListener("change", () =>
      update({ remote: { allowNetwork: els.remoteNetwork.checked } }),
    );

    els.copyUrl.addEventListener("click", () => {
      api
        .copyServerUrl()
        .then(() => flashSaved())
        .catch(() => {});
    });
    els.openOutput.addEventListener("click", () => api.openOutputPage().catch(() => {}));
    els.openLogs.addEventListener("click", () => api.openLogs().catch(() => {}));

    els.showMedia.addEventListener("click", () => mediaAction(() => api.openMediaFolder()));
    els.chooseMedia.addEventListener("click", () =>
      mediaAction(() =>
        api.chooseMediaFolder().then((folder) => {
          if (folder) flashSaved();
        }),
      ),
    );
    els.defaultMedia.addEventListener("click", () =>
      mediaAction(() => api.updateSettings({ media: { folder: "" } }).then(flashSaved)),
    );

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") window.close();
    });
  }

  function focusSection(section) {
    const map = {
      resolution: els.width,
      frameRate: els.frameRate,
      outputWindow: els.outputWindow,
      name: els.name,
      server: els.allowNetwork,
      remote: els.remoteEnabled,
      media: els.chooseMedia,
    };
    const target = map[section];
    if (!target) return;
    // For a switch, show the whole card: what it does is told on the lines around it
    const shown = target.type === "checkbox" ? target.closest(".card") : target;
    shown.scrollIntoView({ block: "center" });
    target.focus({ preventScroll: true });
    if (typeof target.select === "function") target.select();
  }

  if (!api) {
    document.body.innerHTML =
      '<p class="hint" style="padding:20px">This page only works inside the HYDRACTRL desktop app.</p>';
    return;
  }

  bind();
  api.onState(render);
  api.onFocusSection(focusSection);
  // Coming back from the system's network settings: this computer's
  // addresses may have changed
  window.addEventListener("focus", () => {
    api
      .getState()
      .then(render)
      .catch(() => {});
  });
  api
    .getState()
    .then((initial) => {
      render(initial);
      const section = window.location.hash.replace(/^#/, "");
      if (section) setTimeout(() => focusSection(section), 50);
    })
    .catch((error) => console.error("could not load state", error));
})();

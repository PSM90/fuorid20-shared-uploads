/**
 * Fuori D20: Shared Uploads
 * Modulo per caricare e gestire file condivisi direttamente da Foundry.
 */

const MODULE_ID = "fuorid20-shared-uploads";
const loc = (key) => game.i18n.localize(`${MODULE_ID}.${key}`);

/* ───────────────────────────── SETTINGS ───────────────────────────── */

Hooks.once("init", () => {

    game.settings.register(MODULE_ID, "uploadFolder", {
        name: `${MODULE_ID}.settings.uploadFolder.name`,
        hint: `${MODULE_ID}.settings.uploadFolder.hint`,
        scope: "world",
        config: true,
        type: String,
        default: "shared-uploads",
    });

    game.settings.registerMenu(MODULE_ID, "openManager", {
        name: `${MODULE_ID}.settings.openManager.name`,
        label: `${MODULE_ID}.settings.openManager.label`,
        hint: `${MODULE_ID}.settings.openManager.hint`,
        icon: "fas fa-cloud-upload-alt",
        type: SharedFileManager,
        restricted: false,
    });

    _setupSocketRelay();
});

/* ─────────────────── SCENE CONTROLS BUTTON ─────────────────── */

Hooks.on("getSceneControlButtons", (controls) => {
    if (!game.user.isGM) return;

    controls.push({
        name: "shared-uploads",
        title: loc("module-name"),
        icon: "fas fa-cloud-upload-alt",
        layer: "controls",
        visible: true,
        tools: [
            {
                name: "open-manager",
                title: loc("manager.title"),
                icon: "fas fa-cloud-upload-alt",
                button: true,
                onClick: () => new SharedFileManager().render(true),
            }
        ],
        activeTool: "open-manager",
    });
});

/* ─────────── Chat command /upload ─────────── */

Hooks.on("chatMessage", (chatLog, message) => {
    if (message.trim().toLowerCase() === "/upload" && game.user.isGM) {
        new SharedFileManager().render(true);
        return false;
    }
});

/* ─────────── Notifica iniziale ─────────── */

Hooks.once("ready", () => {
    if (game.user.isGM) {
        console.log(`${MODULE_ID} | Modulo attivo. Usa il bottone ☁️ nella sidebar o digita /upload in chat.`);
    }
});

/* ──────────────── HELPER: file type detection ──────────────── */

function getFileType(filename) {
    const ext = filename.split(".").pop().toLowerCase();
    const map = {
        png: "image", jpg: "image", jpeg: "image", webp: "image",
        gif: "image", svg: "image", bmp: "image", avif: "image",
        mp3: "audio", ogg: "audio", wav: "audio", flac: "audio",
        m4a: "audio", aac: "audio", webm: "audio",
        mp4: "video", mkv: "video",
        pdf: "document", json: "document", txt: "document",
    };
    return map[ext] || "other";
}

function getFileIcon(type) {
    const icons = {
        image: "fas fa-image",
        audio: "fas fa-music",
        video: "fas fa-film",
        document: "fas fa-file-alt",
        other: "fas fa-file",
    };
    return icons[type] || icons.other;
}

/* ─────────── Storage source detection ─────────── */

/**
 * Su The Forge, "data" mappa alla Forge Assets Library personale dell'utente,
 * che richiede autenticazione Forge. I GM ospiti senza account Forge ricevono
 * "Access Unauthorized". Il source "forgevtt" usa invece lo storage del
 * proprietario del mondo, già autenticato sull'istanza Forge.
 */
function getStorageSource() {
    if (typeof ForgeVTT !== "undefined" && ForgeVTT.usingTheForge) {
        return "forgevtt";
    }
    return "data";
}

/* ─────────── Forge auth detection ─────────── */

function _isOnForge() {
    return typeof ForgeVTT !== "undefined" && ForgeVTT.usingTheForge;
}

/**
 * Controlla se l'utente corrente ha credenziali Forge valide.
 * ForgeAPI.getUserKey() restituisce null/undefined se non autenticato.
 */
function _hasForgeAuth() {
    if (!_isOnForge()) return true; // non siamo su The Forge, non serve auth Forge
    try {
        return typeof ForgeAPI !== "undefined" && !!ForgeAPI.getUserKey?.();
    } catch {
        return false;
    }
}

/**
 * Indica se l'upload deve passare per il relay socket
 * (utente su The Forge senza account Forge).
 */
function _needsRelay() {
    return _isOnForge() && !_hasForgeAuth();
}

/* ─────────── Socket Relay ─────────── */

/**
 * Protocollo relay per upload/browse su The Forge senza auth personale.
 *
 * Flusso upload:
 *   Guest GM → relay-start → GM autenticato
 *   Guest GM → relay-chunk (N volte, 256 KB ciascuno) → GM autenticato
 *   Guest GM → relay-done → GM autenticato → FilePicker.upload → relay-response → Guest GM
 *
 * Flusso browse:
 *   Guest GM → browse-request → GM autenticato → FilePicker.browse → browse-response → Guest GM
 */

const _CHUNK_SIZE = 256 * 1024; // 256 KB per chunk (base64)
const _pending = new Map();      // requestId → { resolve, reject, timer }
const _incoming = new Map();     // requestId → { meta, chunks[] }

function _setupSocketRelay() {
    game.socket.on(`module.${MODULE_ID}`, async (msg) => {

        /* ── Lato GM autenticato: gestisce le richieste in arrivo ── */
        if (game.user.isGM && _hasForgeAuth()) {

            if (msg.type === "relay-start") {
                _incoming.set(msg.requestId, {
                    fileName: msg.fileName,
                    fileType: msg.fileType,
                    folder: msg.folder,
                    totalChunks: msg.totalChunks,
                    chunks: new Array(msg.totalChunks),
                });
                return;
            }

            if (msg.type === "relay-chunk") {
                const entry = _incoming.get(msg.requestId);
                if (entry) entry.chunks[msg.chunkIndex] = msg.data;
                return;
            }

            if (msg.type === "relay-done") {
                const entry = _incoming.get(msg.requestId);
                _incoming.delete(msg.requestId);
                if (!entry) return;

                // Ricostruisce il file dai chunk base64
                const combined = entry.chunks.join("");
                const binary = atob(combined);
                const bytes = new Uint8Array(binary.length);
                for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
                const file = new File([bytes], entry.fileName, { type: entry.fileType });

                try {
                    const res = await FilePicker.upload(getStorageSource(), entry.folder, file, {});
                    game.socket.emit(`module.${MODULE_ID}`, {
                        type: "relay-response",
                        requestId: msg.requestId,
                        success: true,
                        path: res?.path,
                    });
                } catch (err) {
                    game.socket.emit(`module.${MODULE_ID}`, {
                        type: "relay-response",
                        requestId: msg.requestId,
                        success: false,
                        error: err.message,
                    });
                }
                return;
            }

            if (msg.type === "browse-request") {
                try {
                    const result = await FilePicker.browse(getStorageSource(), msg.folder);
                    game.socket.emit(`module.${MODULE_ID}`, {
                        type: "browse-response",
                        requestId: msg.requestId,
                        success: true,
                        files: result.files || [],
                    });
                } catch (err) {
                    game.socket.emit(`module.${MODULE_ID}`, {
                        type: "browse-response",
                        requestId: msg.requestId,
                        success: false,
                        error: err.message,
                    });
                }
                return;
            }
        }

        /* ── Lato richiedente: gestisce le risposte ── */
        if (msg.type === "relay-response" || msg.type === "browse-response") {
            const pending = _pending.get(msg.requestId);
            if (!pending) return;
            clearTimeout(pending.timer);
            _pending.delete(msg.requestId);
            if (msg.success) pending.resolve(msg);
            else pending.reject(new Error(msg.error || "Errore relay."));
        }
    });
}

/** Invia un messaggio socket e aspetta la risposta corrispondente. */
function _makeRequest(msg, timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            _pending.delete(msg.requestId);
            reject(new Error(loc("manager.relay-timeout")));
        }, timeoutMs);
        _pending.set(msg.requestId, { resolve, reject, timer });
        game.socket.emit(`module.${MODULE_ID}`, msg);
    });
}

/** Richiede il browse tramite relay a un GM autenticato. */
async function _relayBrowse(folder) {
    const requestId = foundry.utils.randomID();
    const result = await _makeRequest({ type: "browse-request", requestId, folder });
    return { files: result.files };
}

/** Richiede l'upload tramite relay a un GM autenticato, con chunking. */
function _relayUpload(folder, file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error(loc("manager.upload-error")));
        reader.onload = async () => {
            try {
                const base64 = reader.result.split(",")[1];
                const requestId = foundry.utils.randomID();

                // Suddivide in chunk
                const chunks = [];
                for (let i = 0; i < base64.length; i += _CHUNK_SIZE) {
                    chunks.push(base64.slice(i, i + _CHUNK_SIZE));
                }

                // Invia metadata
                game.socket.emit(`module.${MODULE_ID}`, {
                    type: "relay-start",
                    requestId,
                    fileName: file.name,
                    fileType: file.type,
                    folder,
                    totalChunks: chunks.length,
                });

                // Invia i chunk
                for (let i = 0; i < chunks.length; i++) {
                    game.socket.emit(`module.${MODULE_ID}`, {
                        type: "relay-chunk",
                        requestId,
                        chunkIndex: i,
                        data: chunks[i],
                    });
                }

                // Segnala fine e aspetta risposta
                const result = await _makeRequest({ type: "relay-done", requestId });
                resolve({ path: result.path });
            } catch (err) {
                reject(err);
            }
        };
        reader.readAsDataURL(file);
    });
}

/* ─────────────── MAIN APPLICATION ─────────────── */

class SharedFileManager extends FormApplication {

    constructor(...args) {
        super(...args);
        this._activeTab = "upload";
    }

    static get defaultOptions() {
        return foundry.utils.mergeObject(super.defaultOptions, {
            id: "shared-file-manager",
            title: loc("manager.title"),
            template: `modules/${MODULE_ID}/templates/file-browser.html`,
            width: 680,
            height: 620,
            resizable: true,
            closeOnSubmit: false,
        });
    }

    getData() {
        return {};
    }

    /* ─────────── Listeners ─────────── */

    activateListeners(html) {
        super.activateListeners(html);
        const el = html[0] ?? html;

        // Tab switching
        el.querySelectorAll(".tab-btn").forEach(btn => {
            btn.addEventListener("click", (e) => {
                e.preventDefault();
                const tab = btn.dataset.tab;
                this._activeTab = tab;

                el.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
                el.querySelectorAll(".tab-content").forEach(s => s.classList.toggle("active", s.dataset.tab === tab));

                if (tab === "browser") this._loadBrowser(el);
            });
        });

        // Drop zone
        const dropZone = el.querySelector("#shared-drop-zone");
        const fileInput = el.querySelector("#shared-file-input");

        dropZone.addEventListener("click", () => fileInput.click());

        dropZone.addEventListener("dragover", (e) => {
            e.preventDefault();
            dropZone.classList.add("drag-over");
        });
        dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag-over"));
        dropZone.addEventListener("drop", (e) => {
            e.preventDefault();
            dropZone.classList.remove("drag-over");
            if (e.dataTransfer.files.length) this._uploadFiles(e.dataTransfer.files, el);
        });

        fileInput.addEventListener("change", () => {
            if (fileInput.files.length) this._uploadFiles(fileInput.files, el);
            fileInput.value = "";
        });

        if (this._activeTab === "browser") {
            el.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === "browser"));
            el.querySelectorAll(".tab-content").forEach(s => s.classList.toggle("active", s.dataset.tab === "browser"));
            this._loadBrowser(el);
        }
    }

    /* ─────────── Upload logic ─────────── */

    async _uploadFiles(fileList, root) {
        const folder = game.settings.get(MODULE_ID, "uploadFolder");
        const progressEl = root.querySelector("#shared-upload-progress");
        const resultsEl = root.querySelector("#shared-upload-results");
        const progressFill = root.querySelector(".progress-bar__fill");

        progressEl.classList.remove("hidden");
        resultsEl.innerHTML = "";

        const files = Array.from(fileList);
        let done = 0;

        for (const file of files) {
            try {
                progressFill.style.width = `${(done / files.length) * 100}%`;

                const response = _needsRelay()
                    ? await _relayUpload(folder, file)
                    : await FilePicker.upload(getStorageSource(), folder, file, {});

                done++;
                progressFill.style.width = `${(done / files.length) * 100}%`;

                if (response?.path) {
                    const url = response.path;
                    resultsEl.innerHTML += this._buildResultCard(file.name, url);
                    ui.notifications.info(`${loc("manager.upload-success")} — ${file.name}`);
                } else {
                    resultsEl.innerHTML += `<p class="upload-error-msg"><i class="fas fa-exclamation-triangle"></i> ${file.name}: ${loc("manager.upload-error")}</p>`;
                }
            } catch (err) {
                console.error(`${MODULE_ID} | Upload error:`, err);
                resultsEl.innerHTML += `<p class="upload-error-msg"><i class="fas fa-exclamation-triangle"></i> ${file.name}: ${err.message || loc("manager.upload-error")}</p>`;
                done++;
            }
        }

        // Bind copy buttons
        resultsEl.querySelectorAll(".btn-copy-url").forEach(btn => {
            btn.addEventListener("click", (e) => {
                e.preventDefault();
                this._copyUrl(btn.dataset.url, btn);
            });
        });

        setTimeout(() => progressEl.classList.add("hidden"), 1500);
    }

    _buildResultCard(name, url) {
        const type = getFileType(name);
        const icon = getFileIcon(type);
        const preview = type === "image"
            ? `<img class="result-thumb" src="${url}" alt="${name}" />`
            : `<i class="${icon} result-icon-large"></i>`;

        return `
      <div class="upload-result-card">
        <div class="result-preview">${preview}</div>
        <div class="result-info">
          <span class="result-name">${name}</span>
          <div class="result-url-row">
            <input type="text" class="result-url-input" value="${url}" readonly />
            <button class="btn-copy-url" data-url="${url}" title="${loc("manager.btn-copy")}">
              <i class="fas fa-clipboard"></i>
            </button>
          </div>
        </div>
      </div>`;
    }

    /* ─────────── Browser logic ─────────── */

    async _loadBrowser(root) {
        const folder = game.settings.get(MODULE_ID, "uploadFolder");
        const grid = root.querySelector("#shared-file-grid");
        const loading = root.querySelector("#shared-browser-loading");
        const empty = root.querySelector("#shared-browser-empty");

        grid.innerHTML = "";
        loading.classList.remove("hidden");
        empty.classList.add("hidden");

        try {
            const result = _needsRelay()
                ? await _relayBrowse(folder)
                : await FilePicker.browse(getStorageSource(), folder);

            loading.classList.add("hidden");

            const files = result.files || [];
            if (!files.length) {
                empty.classList.remove("hidden");
                return;
            }

            for (const filePath of files) {
                const name = filePath.split("/").pop();
                const type = getFileType(name);
                grid.innerHTML += this._buildFileCard(name, filePath, type);
            }

            grid.querySelectorAll(".btn-copy-url").forEach(btn => {
                btn.addEventListener("click", (e) => {
                    e.preventDefault();
                    this._copyUrl(btn.dataset.url, btn);
                });
            });

            grid.querySelectorAll(".btn-delete-file").forEach(btn => {
                btn.addEventListener("click", async (e) => {
                    e.preventDefault();
                    const confirmed = await Dialog.confirm({
                        title: loc("manager.btn-delete"),
                        content: `<p>${loc("manager.confirm-delete")}</p><p><b>${btn.dataset.name}</b></p>`,
                    });
                    if (confirmed) {
                        try {
                            const src = getStorageSource();
                            await FilePicker.browse(src, folder).then(async () => {
                                const targetPath = btn.dataset.url;
                                const response = await fetch(foundry.utils.getRoute("upload"), {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({
                                        action: "delete",
                                        source: src,
                                        target: targetPath,
                                    }),
                                });
                                if (response.ok) {
                                    ui.notifications.info(loc("manager.delete-success"));
                                    this._loadBrowser(root);
                                } else {
                                    ui.notifications.error(loc("manager.delete-error"));
                                }
                            });
                        } catch (err) {
                            console.error(`${MODULE_ID} | Delete error:`, err);
                            ui.notifications.error(loc("manager.delete-error"));
                        }
                    }
                });
            });
        } catch (err) {
            loading.classList.add("hidden");
            empty.classList.remove("hidden");
        }
    }

    _buildFileCard(name, url, type) {
        const icon = getFileIcon(type);
        let preview;
        if (type === "image") {
            preview = `<img class="file-card__thumb" src="${url}" alt="${name}" loading="lazy" />`;
        } else if (type === "audio") {
            preview = `<div class="file-card__icon-wrap"><i class="${icon}"></i></div>`;
        } else if (type === "video") {
            preview = `<video class="file-card__thumb" src="${url}" muted></video>`;
        } else {
            preview = `<div class="file-card__icon-wrap"><i class="${icon}"></i></div>`;
        }

        return `
      <div class="file-card">
        <div class="file-card__preview">${preview}</div>
        <div class="file-card__footer">
          <span class="file-card__name" title="${name}">${name}</span>
          <div class="file-card__actions">
            <button class="btn-copy-url" data-url="${url}" title="${loc("manager.btn-copy")}">
              <i class="fas fa-clipboard"></i>
            </button>
            <button class="btn-delete-file" data-url="${url}" data-name="${name}" title="${loc("manager.btn-delete")}">
              <i class="fas fa-trash"></i>
            </button>
          </div>
        </div>
      </div>`;
    }

    /* ─────────── Clipboard ─────────── */

    async _copyUrl(url, btn) {
        try {
            await navigator.clipboard.writeText(url);
            ui.notifications.info(loc("manager.copied-notify"));
            const icon = btn.querySelector("i");
            icon.className = "fas fa-check";
            setTimeout(() => { icon.className = "fas fa-clipboard"; }, 1500);
        } catch (err) {
            const tmp = document.createElement("textarea");
            tmp.value = url;
            document.body.appendChild(tmp);
            tmp.select();
            document.execCommand("copy");
            document.body.removeChild(tmp);
            ui.notifications.info(loc("manager.copied-notify"));
        }
    }

    async _updateObject() { }
}

window.SharedFileManager = SharedFileManager;

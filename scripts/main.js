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

/* ─────────── File operations ─────────── */

/**
 * Su The Forge, FilePicker.upload/browse sono intercettati da
 * ForgeVTTFilePickerCore, che richiede le credenziali Forge PERSONALI
 * dell'utente corrente. I GM ospiti senza account Forge ricevono
 * "Access Unauthorized".
 *
 * Soluzione: chiamate dirette al server Foundry (stesso origin).
 * Il browser include automaticamente il cookie di sessione Foundry,
 * e il server — che gira con le credenziali del proprietario del
 * mondo a livello di processo — gestisce il file system senza
 * richiedere auth Forge lato client.
 */

function _isOnForge() {
    return typeof ForgeVTT !== "undefined" && ForgeVTT.usingTheForge;
}

/**
 * Upload diretto al server Foundry, bypassa ForgeVTTFilePickerCore.
 * Funziona per qualsiasi GM nel mondo, con o senza account Forge.
 */
async function _serverUpload(folder, file) {
    const fd = new FormData();
    fd.set("source", "data");
    fd.set("target", folder);
    fd.set("upload", file, file.name);

    const res = await fetch(foundry.utils.getRoute("upload"), {
        method: "POST",
        body: fd,
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

/**
 * Browse diretto via socket Foundry, bypassa FilePicker (e il suo
 * override di The Forge). game.socket.emit usa l'ack socket.io e
 * restituisce una Promise con la risposta del server.
 */
async function _serverBrowse(folder) {
    return game.socket.emit("manageFiles", {
        action: "browseFiles",
        storage: "data",
        target: folder,
    });
}

/** Seleziona la funzione di upload in base all'ambiente. */
async function _upload(folder, file) {
    if (_isOnForge()) return _serverUpload(folder, file);
    return FilePicker.upload("data", folder, file, {});
}

/** Seleziona la funzione di browse in base all'ambiente. */
async function _browse(folder) {
    if (_isOnForge()) return _serverBrowse(folder);
    return FilePicker.browse("data", folder);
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

                const response = await _upload(folder, file);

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
            const result = await _browse(folder);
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
                            const src = "data";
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

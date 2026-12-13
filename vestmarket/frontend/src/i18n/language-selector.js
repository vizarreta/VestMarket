import { LANGUAGE_META, SUPPORTED_LANGUAGES } from "./config.js";
import { defaultI18n } from "./index.js";

const GLOBE_SVG = `<svg class="vm-lang-globe" aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8"/><path d="M12 3a13.5 13.5 0 0 0 0 18 13.5 13.5 0 0 0 0-18Z"/></svg>`;
const CHEVRON_SVG = `<svg class="vm-lang-chevron" aria-hidden="true" viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 8 4 4 4-4"/></svg>`;
const CHECK_SVG = `<svg class="vm-lang-check" aria-hidden="true" viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 10.5 3.5 3.5 7.5-8"/></svg>`;

/**
 * Mounts an accessible, keyboard-navigable language selector widget into `container`.
 * Uses ARIA listbox semantics, Escape/outside-click closing, and clean teardown.
 */
export function mountLanguageSelector(container, options = {}) {
  if (!container) return null;
  const service = options.i18n ?? defaultI18n;
  const doc = options.documentObj ?? container.ownerDocument ?? globalThis.document;
  if (!doc) return null;

  container.innerHTML = "";
  const root = doc.createElement("div");
  root.className = "vm-lang";

  const trigger = doc.createElement("button");
  trigger.type = "button";
  trigger.className = "vm-lang-trigger";
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");

  const codeSpan = doc.createElement("span");
  codeSpan.className = "vm-lang-code";

  trigger.innerHTML = GLOBE_SVG;
  trigger.appendChild(codeSpan);
  trigger.insertAdjacentHTML("beforeend", CHEVRON_SVG);

  const menu = doc.createElement("ul");
  menu.className = "vm-lang-menu";
  menu.setAttribute("role", "listbox");
  menu.hidden = true;
  menu.tabIndex = -1;

  const liveRegion = doc.createElement("span");
  liveRegion.className = "vm-sr-only";
  liveRegion.setAttribute("aria-live", "polite");
  liveRegion.setAttribute("aria-atomic", "true");

  const optionNodes = new Map();
  for (const code of SUPPORTED_LANGUAGES) {
    const meta = LANGUAGE_META[code];
    const li = doc.createElement("li");
    li.className = "vm-lang-option";
    li.setAttribute("role", "option");
    li.setAttribute("data-lang", code);
    li.tabIndex = -1;

    const checkSlot = doc.createElement("span");
    checkSlot.className = "vm-lang-check-slot";
    checkSlot.innerHTML = CHECK_SVG;

    const labelSpan = doc.createElement("span");
    labelSpan.className = "vm-lang-label";
    labelSpan.textContent = meta.nativeName;

    li.appendChild(checkSlot);
    li.appendChild(labelSpan);
    menu.appendChild(li);
    optionNodes.set(code, li);
  }

  root.appendChild(trigger);
  root.appendChild(menu);
  root.appendChild(liveRegion);
  container.appendChild(root);

  let isOpen = false;
  let focusedIndex = 0;

  function syncUi() {
    const active = service.getLanguage();
    const meta = LANGUAGE_META[active] ?? LANGUAGE_META.es;
    const selectLabel = service.t("common:selectLanguage");

    codeSpan.textContent = meta.shortLabel;
    trigger.setAttribute("aria-label", `${selectLabel}: ${meta.nativeName}`);
    trigger.setAttribute("aria-expanded", String(isOpen));
    menu.setAttribute("aria-label", selectLabel);
    root.classList.toggle("is-open", isOpen);
    menu.hidden = !isOpen;

    SUPPORTED_LANGUAGES.forEach((code, idx) => {
      const li = optionNodes.get(code);
      if (!li) return;
      const selected = code === active;
      li.setAttribute("aria-selected", String(selected));
      li.classList.toggle("is-selected", selected);
      if (selected) focusedIndex = idx;
    });
  }

  function focusOptionAt(idx) {
    const wrapped = (idx + SUPPORTED_LANGUAGES.length) % SUPPORTED_LANGUAGES.length;
    focusedIndex = wrapped;
    const code = SUPPORTED_LANGUAGES[wrapped];
    const node = optionNodes.get(code);
    if (node) node.focus();
  }

  function open() {
    if (isOpen) return;
    isOpen = true;
    syncUi();
    focusOptionAt(focusedIndex);
  }

  function close({ restoreFocus = false } = {}) {
    if (!isOpen) return;
    isOpen = false;
    syncUi();
    if (restoreFocus) trigger.focus();
  }

  function choose(code) {
    const prev = service.getLanguage();
    const next = service.setLanguage(code);
    close({ restoreFocus: true });
    if (prev !== next) {
      const meta = LANGUAGE_META[next];
      liveRegion.textContent = service.t("common:languageChangedAnnouncement", {
        language: meta.nativeName,
      });
    }
  }

  const onTriggerClick = (ev) => {
    ev.stopPropagation();
    if (isOpen) close({ restoreFocus: true });
    else open();
  };

  const onTriggerKeyDown = (ev) => {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp" || ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      open();
      if (ev.key === "ArrowUp") focusOptionAt(SUPPORTED_LANGUAGES.length - 1);
    } else if (ev.key === "Escape") {
      close({ restoreFocus: true });
    }
  };

  const onMenuClick = (ev) => {
    const li = ev.target?.closest?.('[role="option"]');
    if (!li) return;
    const code = li.getAttribute("data-lang");
    if (code) choose(code);
  };

  const onMenuKeyDown = (ev) => {
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      focusOptionAt(focusedIndex + 1);
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      focusOptionAt(focusedIndex - 1);
    } else if (ev.key === "Home") {
      ev.preventDefault();
      focusOptionAt(0);
    } else if (ev.key === "End") {
      ev.preventDefault();
      focusOptionAt(SUPPORTED_LANGUAGES.length - 1);
    } else if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      const code = SUPPORTED_LANGUAGES[focusedIndex];
      if (code) choose(code);
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      close({ restoreFocus: true });
    } else if (ev.key === "Tab") {
      close({ restoreFocus: false });
    }
  };

  const onDocClick = (ev) => {
    if (isOpen && !root.contains(ev.target)) {
      close({ restoreFocus: false });
    }
  };

  const onDocKeyDown = (ev) => {
    if (isOpen && ev.key === "Escape") {
      ev.preventDefault();
      close({ restoreFocus: true });
    }
  };

  trigger.addEventListener("click", onTriggerClick);
  trigger.addEventListener("keydown", onTriggerKeyDown);
  menu.addEventListener("click", onMenuClick);
  menu.addEventListener("keydown", onMenuKeyDown);
  doc.addEventListener("click", onDocClick);
  doc.addEventListener("keydown", onDocKeyDown);
  const unsubscribe = service.onLanguageChange(() => syncUi());

  syncUi();

  return {
    open,
    close: () => close({ restoreFocus: false }),
    refresh: syncUi,
    destroy: () => {
      unsubscribe();
      trigger.removeEventListener("click", onTriggerClick);
      trigger.removeEventListener("keydown", onTriggerKeyDown);
      menu.removeEventListener("click", onMenuClick);
      menu.removeEventListener("keydown", onMenuKeyDown);
      doc.removeEventListener("click", onDocClick);
      doc.removeEventListener("keydown", onDocKeyDown);
      container.innerHTML = "";
    },
  };
}

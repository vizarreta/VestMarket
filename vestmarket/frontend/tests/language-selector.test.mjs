import assert from "node:assert/strict";
import test from "node:test";

import { createI18nService } from "../src/i18n/index.js";
import { mountLanguageSelector } from "../src/i18n/language-selector.js";

function makeMiniDom() {
  const listeners = new Map();
  const makeEl = (tagName = "div") => {
    const attrs = new Map();
    const classes = new Set();
    const elListeners = new Map();
    const node = {
      tagName: tagName.toUpperCase(),
      children: [],
      parentNode: null,
      hidden: false,
      tabIndex: -1,
      type: "",
      _textContent: "",
      focused: false,
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        toggle: (n, force) => {
          const on = force === undefined ? !classes.has(n) : Boolean(force);
          if (on) classes.add(n);
          else classes.delete(n);
          return on;
        },
        contains: (n) => classes.has(n),
      },
      set className(val) {
        classes.clear();
        for (const c of String(val).split(/\s+/).filter(Boolean)) classes.add(c);
      },
      get className() {
        return [...classes].join(" ");
      },
      set innerHTML(val) {
        if (val === "") {
          node.children = [];
          node._textContent = "";
        } else {
          node._rawHtml = val;
        }
      },
      get innerHTML() {
        return node._rawHtml ?? "";
      },
      set textContent(v) {
        node._textContent = String(v);
      },
      get textContent() {
        return node._textContent || node.children.map((c) => c.textContent).join("");
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      insertAdjacentHTML: (_pos, html) => {
        node._insertedHtml = (node._insertedHtml ?? "") + html;
      },
      appendChild: (child) => {
        child.parentNode = node;
        node.children.push(child);
        return child;
      },
      contains: (target) => {
        if (target === node) return true;
        return node.children.some((c) => c.contains(target));
      },
      closest: (selector) => {
        let cur = node;
        while (cur) {
          if (selector === '[role="option"]' && cur.getAttribute("role") === "option") {
            return cur;
          }
          cur = cur.parentNode;
        }
        return null;
      },
      focus: () => {
        doc.activeElement = node;
        node.focused = true;
      },
      addEventListener: (ev, fn) => {
        if (!elListeners.has(ev)) elListeners.set(ev, new Set());
        elListeners.get(ev).add(fn);
      },
      removeEventListener: (ev, fn) => elListeners.get(ev)?.delete(fn),
      dispatch: (ev, payload = {}) => {
        const eventObj = {
          key: "",
          target: node,
          preventDefault: () => {},
          stopPropagation: () => {},
          ...payload,
        };
        for (const fn of [...(elListeners.get(ev) ?? [])]) fn(eventObj);
      },
    };
    return node;
  };

  const doc = {
    documentElement: { lang: "es" },
    title: "",
    activeElement: null,
    createElement: (tag) => makeEl(tag),
    querySelectorAll: () => [],
    addEventListener: (ev, fn) => {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev).add(fn);
    },
    removeEventListener: (ev, fn) => listeners.get(ev)?.delete(fn),
    dispatchDoc: (ev, payload = {}) => {
      const eventObj = {
        key: "",
        target: null,
        preventDefault: () => {},
        stopPropagation: () => {},
        ...payload,
      };
      for (const fn of [...(listeners.get(ev) ?? [])]) fn(eventObj);
    },
  };
  return doc;
}

test("language selector mounts accessible dropdown, supports keyboard/mouse selection, and cleans up listeners", () => {
  const doc = makeMiniDom();
  const slot = doc.createElement("div");
  const svc = createI18nService({ storage: null, navigatorObj: null, documentObj: doc });
  svc.init({ lng: "es" });

  const ctrl = mountLanguageSelector(slot, { i18n: svc, documentObj: doc });
  const root = slot.children[0];
  const trigger = root.children[0];
  const menu = root.children[1];
  const live = root.children[2];

  assert.equal(trigger.getAttribute("aria-haspopup"), "listbox");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.equal(menu.getAttribute("role"), "listbox");
  assert.equal(menu.children.length, 3);
  assert.equal(trigger.children[0].textContent, "ES");
  assert.equal(menu.children[0].getAttribute("aria-selected"), "true");

  // Open with ArrowDown, move down to English ("en"), press Enter
  trigger.dispatch("keydown", { key: "ArrowDown" });
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  menu.dispatch("keydown", { key: "ArrowDown" });
  menu.dispatch("keydown", { key: "Enter" });

  assert.equal(svc.getLanguage(), "en");
  assert.equal(trigger.children[0].textContent, "EN");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.ok(live.textContent.includes("English"));

  // Click open, choose pt-BR via mouse option click
  trigger.dispatch("click");
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  menu.dispatch("click", { target: menu.children[2] });
  assert.equal(svc.getLanguage(), "pt-BR");
  assert.equal(trigger.children[0].textContent, "PT-BR");
  assert.equal(menu.children[2].getAttribute("aria-selected"), "true");

  // Open then dismiss with Escape and outside click
  trigger.dispatch("click");
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  doc.dispatchDoc("keydown", { key: "Escape" });
  assert.equal(trigger.getAttribute("aria-expanded"), "false");

  trigger.dispatch("click");
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  doc.dispatchDoc("click", { target: doc.createElement("div") });
  assert.equal(trigger.getAttribute("aria-expanded"), "false");

  ctrl.destroy();
  assert.equal(slot.children.length, 0);
});

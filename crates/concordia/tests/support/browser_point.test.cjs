const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const script = readFileSync(join(__dirname, '../../src/tui/browser_point.js'), 'utf8');

function picker() {
    const element = (id, parentElement = null, previousElementSibling = null) => ({
        id, parentElement, previousElementSibling,
        style: {}, clientWidth: 320, clientHeight: 180,
        getBoundingClientRect: () => ({left: 16, top: 8, right: 80, bottom: 48, width: 64, height: 40}),
        attachShadow: () => ({append() {}}), append() {}, setAttribute() {}, remove() {},
    });
    const html = element('');
    const body = element('', html);
    const listeners = new Map();
    const viewport = { offsetLeft: 0, offsetTop: 0, width: 320, height: 180, scale: 1, addEventListener() {} };
    const window = {visualViewport: viewport, addEventListener: (type, fn) => listeners.set(type, fn)};
    window.top = window;
    const anchor = element('top-left', body);
    const document = {
        body, documentElement: html, createElement: () => element(''), activeElement: body,
        elementFromPoint: () => anchor,
        querySelectorAll: selector => selector === '#duplicate' ? [anchor, body] : [anchor],
    };
    const cssEscape = value => value.replace(/["\[\]]/g, '\\$&');
    const context = vm.createContext({document, window, devicePixelRatio: 2,
        location: {href: 'http://localhost:3000/#fixture', origin: 'http://localhost:3000'},
        CSS: {escape: cssEscape}, TextEncoder, AbortController});
    assert.equal(vm.runInContext(`${script}(location.origin)`, context), true);
    function event(type, options) {
        let prevented = false;
        listeners.get(type)({isTrusted: true, button: 0, ...options,
            preventDefault: () => { prevented = true; }, stopImmediatePropagation() {}});
        return prevented;
    }
    return {element, body, context, event, document, viewport};
}

test('plain keys and a detail-zero click cannot pick the element at the origin', () => {
    const {context, event, document, body, element} = picker();
    document.activeElement = element('focused', body);
    assert.equal(event('keydown', {key: 'Tab'}), false);
    for (const key of ['Enter', ' ']) {
        assert.equal(event('keydown', {key}), true);
        assert.equal(event('keyup', {key}), true);
    }
    assert.equal(event('click', {detail: 0}), true);
    assert.equal(context.concordiaPoint, undefined);
    assert.equal(event('keydown', {key: 'Enter', altKey: true}), true);
    assert.equal(context.concordiaPoint.selector, '#focused');
});

test('a pointer click selects the hit target and a scripted click is ignored', () => {
    const {context, event} = picker();
    assert.equal(event('click', {detail: 1, isTrusted: false}), false);
    assert.equal(context.concordiaPoint, undefined);
    assert.equal(event('pointerdown'), true);
    assert.equal(event('pointerup'), true);
    assert.equal(event('click', {detail: 1}), true);
    assert.equal(context.concordiaPoint.selector, '#top-left');
});

test('quoted, bracketed and Unicode IDs are escaped for the DOM selector', () => {
    const {body, context, event, document, element} = picker();
    document.activeElement = element('save"[ż]', body);
    event('keydown', {key: 'Enter', altKey: true});
    assert.equal(context.concordiaPoint.selector, String.raw`#save\"\[ż\]`);
    assert.equal(context.concordiaPoint.url, 'http://localhost:3000/#fixture');
});

test('deep paths skip duplicate and oversized IDs, preserving sibling indices', () => {
    const {body, context, event, document, element} = picker();
    let parent = element('nearest', body);
    parent = element('duplicate', parent, element('earlier-sibling'));
    for (let i = 0; i < 50; i++) parent = element('', parent);
    document.activeElement = element('[Żółć]'.repeat(200), parent);
    event('keydown', {key: 'Enter', altKey: true});
    assert.equal(context.concordiaPoint.selector, '#nearest > :nth-child(2)' + ' > :nth-child(1)'.repeat(51));
});

test('an unselectable focus stays empty and Escape cancels', () => {
    const {context, event} = picker();
    event('keydown', {key: 'Enter', altKey: true});
    assert.equal(context.concordiaPoint, undefined);
    event('keydown', {key: 'Escape'});
    assert.equal(context.concordiaPoint.cancelled, true);
});

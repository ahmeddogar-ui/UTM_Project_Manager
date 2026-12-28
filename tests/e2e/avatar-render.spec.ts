import { test, expect } from '@playwright/test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * THE GROUP-VS-PERSON AVATAR RULE.
 *
 * Stated in components/shared/Avatar.tsx: "a group should never be mistaken for
 * one [person]". It is the only rule in this codebase that is purely visual,
 * which is exactly why it has never been tested — it cannot be checked by
 * reading a database row, and TESTING_LOG.md lists it as never looked at.
 *
 * These tests render the real components to static markup and assert the
 * contrast properties directly, so the rule is enforced mechanically rather
 * than by whoever last looked at the screen.
 *
 * lib/store.tsx is stubbed because AvatarInitials calls useApp() purely to map
 * a display name to a person id for colouring. Everything under test here is
 * the markup, not the lookup — and the store's module scope constructs a
 * Supabase browser client, which has no business running inside a unit test.
 */

const NodeModule = require('module');
const nodePath = require('path');
const storePath = require.resolve('../../lib/store');

// A real Module instance, not a bare object: Node and Playwright's loader walk
// `paths` / `children` on cache entries, and a plain object makes them throw.
const stub = new NodeModule(storePath, module);
stub.filename = storePath;
stub.paths = NodeModule._nodeModulePaths(nodePath.dirname(storePath));
stub.loaded = true;
stub.exports = {
  useApp: () => ({
    getPersonByName: (name: string) => ({ id: `PID-${name}`, name }),
  }),
};
require.cache[storePath] = stub;

const { Avatar, AvatarInitials, GroupAvatar, GroupAvatarInitials } =
  require('../../components/shared/Avatar') as typeof import('../../components/shared/Avatar');
const { getInitials, getAvatarColor } =
  require('../../lib/avatar') as typeof import('../../lib/avatar');

/**
 * Playwright transpiles JSX with its own runtime, so a .tsx component imported
 * into a test returns Playwright-shaped nodes ({__pw_type, type, props, key}),
 * not React elements — react-dom refuses them. This walks that tree and rebuilds
 * it with React.createElement so the REAL component output can be rendered.
 * Anything already a React element (e.g. lucide's <Users/>, which lives in
 * node_modules and is therefore untransformed) is passed through untouched.
 */
function toReact(node: any): any {
  if (node === null || node === undefined || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(toReact);
  if (node.$$typeof) return node; // genuine React element
  if (node.type === undefined) return node;

  const { children, ...rest } = node.props || {};
  const kids = children === undefined ? [] : Array.isArray(children) ? children : [children];
  return React.createElement(wrapComponent(node.type), { ...rest, key: node.key }, ...kids.map(toReact));
}

/**
 * A transformed component nested inside another (GroupAvatar renders
 * GroupAvatarInitials) is only called later, by React — and returns a
 * Playwright node again. Wrapping the function type converts that output too.
 * Non-function types (host tags, lucide's forwardRef icons) pass through.
 */
const wrapped = new Map<Function, Function>();
function wrapComponent(type: any) {
  if (typeof type !== 'function') return type;
  if (!wrapped.has(type)) {
    const W = (props: any) => toReact(type(props));
    Object.defineProperty(W, 'name', { value: type.name || 'Wrapped' });
    wrapped.set(type, W);
  }
  return wrapped.get(type);
}

const render = (Component: any, props: any) => renderToStaticMarkup(toReact(Component(props)));
const person = (name: string | null, size: any = 'sm') => render(AvatarInitials, { name, size });
const group = (name: string | null, size: any = 'sm') => render(GroupAvatarInitials, { name, size });

/** Text content with all tags stripped — what a human actually reads. */
const textOf = (markup: string) => markup.replace(/<[^>]*>/g, '').trim();

// ───────────────────────────────────────────────────────────────────────────
// The rule itself
// ───────────────────────────────────────────────────────────────────────────

test.describe('avatar rule · a group must never look like a person', () => {
  test('a person avatar shows initials; a group avatar shows none', async () => {
    expect(textOf(person('Dana Al-Example')), 'a person is identified by their initials').toBe('DA');
    expect(textOf(group('Events Team')), 'a group must not render letters — at 24px two letters read as a human').toBe('');
  });

  test('a group avatar carries a glyph; a person avatar does not', async () => {
    expect(group('Events Team'), 'the group chip should contain the Users glyph').toContain('<svg');
    expect(person('Dana Al-Example'), 'a person chip is initials only, no icon').not.toContain('<svg');
  });

  test('a person is a solid fill; a group is a tint plus a border', async () => {
    const p = person('Dana Al-Example');
    const g = group('Events Team');

    // Person: full-strength colour, white text, no border.
    expect(p, 'person chip should be filled with a full-opacity colour').toMatch(/background-color:\s*#[0-9A-Fa-f]{6}\s*[;"]/);
    expect(p, 'person chip should use white initials').toContain('text-white');
    expect(p, 'person chip should have no border').not.toContain('border:');

    // Group: 8%-alpha tint (the trailing "14"), and a border that dominates.
    expect(g, 'group chip should be tinted, not filled (…14 == 8% alpha)').toMatch(/background-color:\s*#[0-9A-Fa-f]{6}14/);
    expect(g, 'group chip should draw a solid border as its dominant edge').toMatch(/border:\s*1px solid #[0-9A-Fa-f]{6}/);
  });

  test('a group and a person with the SAME name still render differently', async () => {
    // The worst case for the rule: someone names a group after a person, or a
    // person's name matches a team name.
    const name = 'Marketing';
    expect(person(name), 'identical names must not produce identical chips').not.toBe(group(name));
    expect(textOf(person(name)), 'the person still shows initials').toBe('M');
    expect(textOf(group(name)), 'the group still shows none').toBe('');
  });

  test('the rule holds at every size (xs, sm, md)', async () => {
    for (const size of ['xs', 'sm', 'md'] as const) {
      expect(group('Events Team', size), `group at ${size} should keep its glyph`).toContain('<svg');
      expect(textOf(group('Events Team', size)), `group at ${size} should stay letterless`).toBe('');
      expect(textOf(person('Dana Al-Example', size)), `person at ${size} should keep initials`).toBe('DA');
    }
  });

  test('the group chip is a different shape from the person chip', async () => {
    expect(group('Events Team'), 'groups use the softer rounded-md corner').toContain('rounded-md');
    expect(person('Dana Al-Example'), 'people use the tighter rounded corner').toMatch(/rounded[^-]/);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Identification on hover
// ───────────────────────────────────────────────────────────────────────────

test.describe('avatar rule · hover identification', () => {
  test('a group chip announces itself as a group', async () => {
    expect(group('Events Team'), 'the tooltip must disambiguate a group from a person').toContain('title="Events Team (group)"');
  });

  test('a person chip carries the bare name', async () => {
    expect(person('Dana Al-Example'), 'a person tooltip is just the name').toContain('title="Dana Al-Example"');
  });

  test('the labelled variants render the name beside the chip', async () => {
    const g = render(GroupAvatar, { name: 'Events Team', size: 'sm' });
    expect(textOf(g), 'GroupAvatar should show the group name').toBe('Events Team');
    expect(g, 'and keep the glyph treatment').toContain('<svg');

    const p = render(Avatar, { name: 'Dana Al-Example', size: 'sm' });
    expect(textOf(p), 'Avatar should show initials then the name').toBe('DADana Al-Example');
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Colour behaviour
// ───────────────────────────────────────────────────────────────────────────

test.describe('avatar rule · colour', () => {
  test('two different groups are distinguishable from each other', async () => {
    // Dropping initials costs a group its cheapest identifier, so colour has to
    // carry that weight instead.
    const names = ['Events Team', 'Marketing', 'Finance', 'Equity', 'Campaigns'];
    const colours = names.map(n => (group(n).match(/border:\s*1px solid (#[0-9A-Fa-f]{6})/) || [])[1]);
    expect(new Set(colours).size, `groups should not all share one colour: ${colours.join(', ')}`).toBeGreaterThan(1);
  });

  test('a group keeps the same colour across renders and sizes', async () => {
    const colourOf = (markup: string) => (markup.match(/border:\s*1px solid (#[0-9A-Fa-f]{6})/) || [])[1];
    const a = colourOf(group('Events Team', 'xs'));
    const b = colourOf(group('Events Team', 'md'));
    expect(a, 'colour must be deterministic, not random per render').toBe(b);
  });

  test('group colour is derived from the name, person colour from the id', async () => {
    // A deliberate asymmetry worth pinning: renaming a group changes its colour;
    // renaming a person does not, because people are coloured by people.id.
    const g = (group('Events Team').match(/border:\s*1px solid (#[0-9A-Fa-f]{6})/) || [])[1];
    expect(g, 'group colour should come from getAvatarColor(name)').toBe(getAvatarColor('Events Team'));

    const p = (person('Dana Al-Example').match(/background-color:\s*(#[0-9A-Fa-f]{6})/) || [])[1];
    expect(p, 'person colour should come from getAvatarColor(person.id)').toBe(getAvatarColor('PID-Dana Al-Example'));
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Empty and hostile input
// ───────────────────────────────────────────────────────────────────────────

test.describe('avatar rule · empty and hostile input', () => {
  test('a null name renders a neutral placeholder on both sides, without crashing', async () => {
    expect(textOf(person(null)), 'a person with no name falls back to ?').toBe('?');
    const g = group(null);
    expect(textOf(g), 'a group with no name shows no letters either').toBe('');
    expect(g, 'and keeps the glyph so it still reads as a group').toContain('<svg');
  });

  test('an empty-string name does not crash either component', async () => {
    // '' is falsy, so both components take the null branch. Worth pinning: the
    // database accepts a blank group name (see groups-api.spec.ts), so this is
    // reachable with real data.
    expect(() => person('')).not.toThrow();
    expect(() => group('')).not.toThrow();
    expect(group(''), 'a blank-named group still renders as a group').toContain('<svg');
  });

  test('a name of only whitespace does not produce a broken chip', async () => {
    expect(() => person('   ')).not.toThrow();
    expect(() => group('   ')).not.toThrow();
    expect(textOf(group('   ')), 'still no letters').toBe('');
  });

  test('markup in a name is escaped, not rendered', async () => {
    const evil = '<img src=x onerror=alert(1)>';
    expect(group(evil), 'a group name must never inject markup').not.toContain('<img');
    expect(group(evil), 'it should be escaped in the title attribute').toContain('&lt;img');
    expect(person(evil), 'same for a person name').not.toContain('<img');
  });

  test('emoji and unicode names render without letters leaking into a group chip', async () => {
    expect(textOf(group('🎪 Events 学生会')), 'group stays letterless whatever the script').toBe('');
    expect(textOf(person('Zoë Ünicode')), 'person initials handle accents').toBe('ZÜ');
  });

  test('a very long name does not change the chip size', async () => {
    const long = 'Events Team '.repeat(100);
    expect(group(long), 'chip sizing is fixed by class, not content').toContain('w-6 h-6');
    expect(textOf(group(long)), 'and no part of the name leaks into the chip').toBe('');
  });
});

// ───────────────────────────────────────────────────────────────────────────
// The pure helpers underneath
// ───────────────────────────────────────────────────────────────────────────

test.describe('avatar rule · getInitials / getAvatarColor', () => {
  test('initials come from the first and last word', async () => {
    expect(getInitials('Dana Al-Example')).toBe('DA');
    expect(getInitials('Sam Grey El-Example'), 'middle names are skipped').toBe('SE');
  });

  test('a single-word name yields one letter', async () => {
    expect(getInitials('Riley')).toBe('R');
  });

  test('extra whitespace is ignored', async () => {
    expect(getInitials('  Dana   Al-Example  ')).toBe('DA');
  });

  test('an empty name does not throw', async () => {
    expect(() => getInitials('')).not.toThrow();
    expect(getInitials('')).toBe('');
  });

  test('colour assignment is deterministic and inside the palette', async () => {
    const palette = ['#7C3AED', '#2563EB', '#0891B2', '#059669', '#D97706', '#DC2626', '#DB2777', '#9333EA', '#0284C7', '#65A30D'];
    for (const id of ['MBR-001', 'G-001', 'QA_LEAD_20260719', '🎪']) {
      const c = getAvatarColor(id);
      expect(palette, `${id} should map into the palette`).toContain(c);
      expect(getAvatarColor(id), 'and map there every time').toBe(c);
    }
  });
});

// Just enough of a DOM for public/core/patch.js: elements and text with the parts of the interface it uses.
class Node {
  constructor(type) {
    this.nodeType = type;
    this.childNodes = [];
    this.parent = null;
  }

  get firstChild() {
    return this.childNodes[0] ?? null;
  }

  get nextSibling() {
    const all = this.parent?.childNodes ?? [];
    return all[all.indexOf(this) + 1] ?? null;
  }

  remove() {
    if (this.parent) this.parent.childNodes = this.parent.childNodes.filter((n) => n !== this);
    this.parent = null;
  }

  insertBefore(node, at) {
    if (node.parent) node.moves = (node.moves ?? 0) + 1;
    node.remove();
    const i = at ? this.childNodes.indexOf(at) : this.childNodes.length;
    if (i < 0) throw new Error('NotFoundError');
    this.childNodes.splice(i, 0, node);
    node.parent = this;
  }

  isEqualNode(o) {
    return this.outer() === o.outer();
  }
}

class Element extends Node {
  constructor(name, attrs, children) {
    super(1);
    this.localName = name;
    this.map = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
    for (const c of children) this.insertBefore(typeof c === 'string' ? text(c) : c, null);
    if (name === 'input') {
      this.type = attrs.type ?? 'text';
      this.value = attrs.value ?? '';
      this.checked = 'checked' in attrs;
    }
  }

  get attributes() {
    return [...this.map].map(([name, value]) => ({ name, value }));
  }

  hasAttribute(k) {
    return this.map.has(k);
  }

  getAttribute(k) {
    return this.map.get(k) ?? null;
  }

  setAttribute(k, v) {
    this.map.set(k, String(v));
  }

  removeAttribute(k) {
    this.map.delete(k);
  }

  outer() {
    return `<${this.localName}${[...this.map].sort().map(([k, v]) => ` ${k}="${v}"`).join('')}>${this.childNodes.map((c) => c.outer()).join('')}</>`;
  }
}

const text = (s) => Object.assign(new Node(3), { nodeValue: s, outer() { return this.nodeValue; } });

/** h('div', { id: 'x' }, 'text', h('b')) */
export const h = (name, attrs = {}, ...children) => new Element(name, attrs, children);

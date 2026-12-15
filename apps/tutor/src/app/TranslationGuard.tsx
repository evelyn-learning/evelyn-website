'use client';

/**
 * A browser's page translation (Chrome's "Translate this page") replaces the page's text nodes with its own elements. When the
 * lesson next changes such a text, React removes a node that is no longer where it put it, the browser throws ("Failed to
 * execute 'removeChild' on 'Node'") and the whole lesson is replaced by "This page couldn't load" (local test, 2026-12-15: a
 * German lesson read through Chrome's translation). A lesson taught in another language is exactly where a parent or a
 * reviewer turns translation on, so the page must survive it: a removal or insertion whose reference node has been moved is
 * skipped, not thrown. A page no translator has touched never reaches these branches.
 */
if (typeof Node === 'function' && Node.prototype && !(Node.prototype as { __translationGuard?: boolean }).__translationGuard) {
  (Node.prototype as { __translationGuard?: boolean }).__translationGuard = true;
  const removeChild = Node.prototype.removeChild;
  Node.prototype.removeChild = function <T extends Node>(this: Node, child: T): T {
    if (child.parentNode !== this) return child;
    return removeChild.call(this, child) as T;
  };
  const insertBefore = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function <T extends Node>(this: Node, node: T, ref: Node | null): T {
    if (ref && ref.parentNode !== this) return insertBefore.call(this, node, null) as T;
    return insertBefore.call(this, node, ref) as T;
  };
}

export default function TranslationGuard() { return null; }

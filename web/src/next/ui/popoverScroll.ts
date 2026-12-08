/** A scroll closes an anchored popover only when it moves the anchor: the scrolled node holds it. A popover at a point
 *  has no anchor and any scroll closes it. A chat feed that follows new text does not close the panel (AGENT-1000). */
export const closesOnScroll = (target: Node, anchor?: Node | null): boolean => !anchor || target.contains(anchor);

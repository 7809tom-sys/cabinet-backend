/**
 * Flip designer handoff with kitchen-shape joints and shared-corner stitching.
 * Kept as a dedicated module so wall-graph payloads stay next to the layout
 * builder the 3D Designer consumes.
 */
export {
  buildFlipDesignerHandoff,
  type FlipDesignerHandoff,
  type FlipDesignerHandoffItem,
} from "./flipQuote";

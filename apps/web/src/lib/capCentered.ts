/**
 * Puts the capitals of a text in the middle of its line, level with an icon beside it, and keeps
 * the height of the line. For a block or a flex item, not for inline text. The 2px it takes above
 * and below and gives back are room for marks such as an Arabic kasra, which `truncate` would cut.
 */
export const CAP_CENTERED =
  "[text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:-my-0.5 supports-[text-box:trim-both_cap_alphabetic]:py-[calc((1lh-1cap)/2+2px)]";

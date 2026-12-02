/** Scroll props of `DataGridRoot`. */
export type DataGridScrollProps = {
  /**
   * Scales the scroll range when the rows need more than 15,000,000 px, so every row stays reachable: a wheel or touch
   * scroll moves the rows 1:1, and the scrollbar maps to the rows in proportion. Below 15,000,000 px it changes nothing.
   * `false` keeps the browser's own scroll range, so the rows past the browser height limit are out of reach. Default `true`.
   */
  enableScrollScaling?: boolean | undefined;
};

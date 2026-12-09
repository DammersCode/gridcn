import type { ComponentProps } from 'react';

/** A docs table that scrolls sideways; the wrapper draws the focus ring, because the fade mask would hide it. */
export function ScrollTable(props: ComponentProps<'table'>) {
  return (
    <div className="my-6 has-focus-visible:ring-2 has-focus-visible:ring-ring">
      <div tabIndex={0} className="relative overflow-auto supports-[animation-timeline:scroll()]:scroll-fade-x prose-no-margin outline-none">
        <table {...props} />
      </div>
    </div>
  );
}

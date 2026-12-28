/**
 * "– End –" after the last row of a card's list, so it's clear nothing more follows.
 * In a `.fit-list` it goes last: when rows are cut off to fit the card it is cut off with them,
 * so it only shows once every row is on screen. Leave it out when the list itself is capped.
 */
export function ListEnd({ as: Tag = 'div' }: { as?: 'div' | 'li' }) {
  return (
    <Tag
      aria-hidden
      className="py-1.5 text-center text-[10px] font-semibold tracking-wide text-slate-400 dark:text-slate-500 select-none"
    >
      – End –
    </Tag>
  );
}

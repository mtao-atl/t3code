import { useGT } from "gt-react";
import { ChevronDownIcon, PinIcon } from "lucide-react";

import { Button } from "../ui/button";
import { Menu, MenuCheckboxItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { ReviewActionButton } from "./ReviewActionButton";

export function ReviewRepositoryPin({
  name,
  pinned,
  onClick,
}: {
  name: string;
  pinned: boolean;
  onClick: () => void;
}) {
  const gt = useGT();
  return (
    <ReviewActionButton
      label={pinned ? gt`Unpin ${{ name }}` : gt`Pin ${{ name }}`}
      aria-pressed={pinned}
      variant="ghost-muted"
      size="icon-xs"
      onClick={onClick}
    >
      <PinIcon className={pinned ? "fill-current text-primary" : undefined} />
    </ReviewActionButton>
  );
}

export function ReviewRepositoryFilter({
  repositories,
  pinned,
  selected,
  onChange,
}: {
  repositories: ReadonlyMap<string, string>;
  pinned: ReadonlySet<string>;
  selected: readonly string[];
  onChange: (ids: string[]) => void;
}) {
  const gt = useGT();
  const all = gt`All repositories`;
  const names = selected.map((id) => repositories.get(id) ?? id);
  const options = [...repositories].sort(
    ([a, nameA], [b, nameB]) =>
      Number(pinned.has(b)) - Number(pinned.has(a)) || nameA.localeCompare(nameB),
  );
  return (
    <Menu>
      <MenuTrigger
        render={<Button variant="ghost-muted" size="compact" />}
        className="min-w-0 max-w-52"
        aria-label={gt`Repository: ${{ name: names.length ? names.join(", ") : all }}`}
      >
        <span className="truncate">{names[0] ?? all}</span>
        {names.length > 1 && (
          <span className="shrink-0 text-xs tabular-nums text-primary">+{names.length - 1}</span>
        )}
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="start" className="max-h-80 max-w-80">
        <MenuCheckboxItem
          checked={!selected.length}
          closeOnClick
          onCheckedChange={() => onChange([])}
        >
          {all}
        </MenuCheckboxItem>
        {options.length > 0 && <MenuSeparator />}
        {options.map(([id, name]) => (
          <MenuCheckboxItem
            key={id}
            checked={selected.includes(id)}
            closeOnClick={false}
            onCheckedChange={(checked) =>
              onChange(checked ? [...selected, id] : selected.filter((item) => item !== id))
            }
          >
            <span className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 wrap-anywhere">{name}</span>
              {pinned.has(id) && <PinIcon className="ms-auto size-3.5 fill-current text-primary" />}
            </span>
          </MenuCheckboxItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

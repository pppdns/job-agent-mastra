"use client";

import { cn } from "cn";
import { ChevronDownIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// A compact multi-select in a popover: a button naming what's picked, a (searchable) list with
// counts and checks. Used by the /jobs filters and the job page's tag editor.

export type FacetOption = { value: string; label: string; count?: number };

export function FacetPicker({
  label,
  options,
  selected,
  onChange,
  searchable = false,
  single = false,
  disabled = false,
  showLabel = true,
  className,
}: {
  label: string;
  options: FacetOption[];
  selected: readonly string[];
  onChange: (values: string[]) => void;
  /** A search field above the list (long lists: tech, country). */
  searchable?: boolean;
  /** Picking one replaces the others and closes the list. */
  single?: boolean;
  disabled?: boolean;
  /** Off where a heading already names the picker: the button shows only what's picked. */
  showLabel?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const labelOf = (v: string) => options.find((o) => o.value === v)?.label ?? v;
  const summary =
    selected.length === 0
      ? null
      : selected.length <= 2
        ? selected.map(labelOf).join(", ")
        : `${selected.length} selected`;
  const toggle = (value: string) => {
    if (single) {
      onChange(selected.includes(value) ? [] : [value]);
      setOpen(false);
      return;
    }
    onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          className={cn(
            "max-w-64",
            selected.length === 0 && "border-dashed text-muted-foreground",
            className,
          )}
        >
          {showLabel ? (
            <span className={cn(summary && "text-muted-foreground")}>{label}</span>
          ) : (
            <span className="sr-only">{label}</span>
          )}
          {summary ? (
            <span className="truncate font-medium text-foreground">{summary}</span>
          ) : (
            !showLabel && <span>None</span>
          )}
          <ChevronDownIcon data-icon="inline-end" className="opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="start">
        <Command>
          {searchable && <CommandInput placeholder={`Search ${label.toLowerCase()}…`} />}
          <CommandList>
            <CommandEmpty>Nothing found.</CommandEmpty>
            <CommandGroup>
              {options.map((o) => (
                <CommandItem
                  key={o.value}
                  value={`${o.label} ${o.value}`}
                  data-checked={selected.includes(o.value)}
                  onSelect={() => toggle(o.value)}
                >
                  <span className="truncate">{o.label}</span>
                  {o.count !== undefined && (
                    <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                      {o.count}
                    </span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
            {selected.length > 0 && !single && (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem value="__clear" onSelect={() => onChange([])}>
                    <XIcon />
                    Clear {label.toLowerCase()}
                  </CommandItem>
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

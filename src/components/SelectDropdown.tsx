import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  sublabel?: string;
}

interface SelectDropdownProps {
  id?: string;
  ariaLabel?: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  prefixIcon?: React.ReactNode;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
}

export const SelectDropdown: React.FC<SelectDropdownProps> = ({
  id,
  ariaLabel,
  value,
  options,
  onChange,
  placeholder = 'Select an option',
  prefixIcon,
  disabled = false,
  className = '',
  triggerClassName = '',
}) => {
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const selectedOption = options.find((opt) => opt.value === value) || null;

  useEffect(() => {
    if (!open) return;

    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  const handleToggle = () => {
    if (disabled) return;
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        const currentIdx = options.findIndex((o) => o.value === value);
        setHighlightedIndex(currentIdx >= 0 ? currentIdx : 0);
      }
      return next;
    });
  };

  const handleSelect = (optValue: string) => {
    onChange(optValue);
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || options.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        const currentIdx = options.findIndex((o) => o.value === value);
        setHighlightedIndex(currentIdx >= 0 ? currentIdx : 0);
      } else {
        setHighlightedIndex((prev) => (prev + 1) % options.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        const currentIdx = options.findIndex((o) => o.value === value);
        setHighlightedIndex(currentIdx >= 0 ? currentIdx : 0);
      } else {
        setHighlightedIndex((prev) => (prev - 1 + options.length) % options.length);
      }
    } else if (e.key === 'Enter' && open && highlightedIndex >= 0 && options[highlightedIndex]) {
      e.preventDefault();
      handleSelect(options[highlightedIndex].value);
    }
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={handleToggle}
        onKeyDown={handleKeyDown}
        className={`w-full bg-white border border-[#E5E5E5] hover:border-[#111111] focus:outline-none focus:border-[#D92332] disabled:opacity-50 rounded-lg px-3 py-2 text-xs font-semibold text-[#111111] flex items-center justify-between gap-2 transition-colors ${triggerClassName}`}
      >
        <span className="flex items-center gap-2 min-w-0 truncate">
          {prefixIcon && <span className="text-[#707070] shrink-0">{prefixIcon}</span>}
          <span className="truncate">{selectedOption ? selectedOption.label : placeholder}</span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 text-[#707070] shrink-0 transition-transform duration-200 ${
            open ? 'rotate-180 text-[#D92332]' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className="absolute left-0 right-0 min-w-[200px] mt-1.5 z-50 bg-white border border-[#E5E5E5] rounded-xl shadow-[0_14px_34px_-10px_rgba(17,17,17,0.2)] py-1.5 max-h-64 overflow-y-auto animate-enter"
        >
          {options.length === 0 ? (
            <div className="px-3.5 py-2.5 text-xs text-[#707070]">No options available</div>
          ) : (
            options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === highlightedIndex;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onClick={() => handleSelect(opt.value)}
                  className={`w-full text-left px-3.5 py-2 text-xs flex items-center justify-between gap-3 transition-colors ${
                    isSelected
                      ? 'bg-[#FDF2F2] text-[#D92332] font-bold'
                      : isHighlighted
                      ? 'bg-[#F7F7F7] text-[#111111] font-medium'
                      : 'bg-white text-[#111111] font-medium hover:bg-[#F7F7F7]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate">{opt.label}</div>
                    {opt.sublabel && (
                      <div className="text-[10px] text-[#707070] font-normal truncate">
                        {opt.sublabel}
                      </div>
                    )}
                  </div>
                  {isSelected && <Check className="h-3.5 w-3.5 text-[#D92332] shrink-0" />}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};

import React, { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Moon, Plus, Search, Settings, Sun, X } from "lucide-react";
import { Avatar, Button, IconButton } from "../primitives";
import type { V2Theme, V2User } from "./types";

export interface V2HeaderProps {
  boardName: string;
  /** Board icon rendered before the name inside the heading. */
  boardIcon?: ReactNode;
  live?: boolean;
  query: string;
  onQueryChange: (query: string) => void;
  onClearSearch: () => void;
  users: readonly V2User[];
  currentUserId?: string;
  theme: V2Theme;
  onToggleTheme: () => void;
  onNewTask: () => void;
  onSettings?: () => void;
  extraActions?: ReactNode;
}

export function V2Header({
  boardName,
  boardIcon,
  live = false,
  query,
  onQueryChange,
  onClearSearch,
  users,
  currentUserId,
  theme,
  onToggleTheme,
  onNewTask,
  onSettings,
  extraActions,
}: V2HeaderProps) {
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingFocus = useRef(false);
  const headerRef = useRef<HTMLElement | null>(null);
  const hasValue = query.length > 0;

  useEffect(() => {
    if (!searching || !pendingFocus.current) return;
    pendingFocus.current = false;
    const input = inputRef.current;
    if (input) {
      input.focus();
      input.select();
    }
  }, [searching]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, select, [contenteditable='true']",
        )
      ) {
        return;
      }
      const isSlash = event.key === "/";
      const isK = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
      if (!isSlash && !isK) return;
      event.preventDefault();
      pendingFocus.current = true;
      setSearching(true);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!searching || hasValue) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        headerRef.current &&
        event.target instanceof Node &&
        !headerRef.current.contains(event.target)
      ) {
        setSearching(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [searching, hasValue]);

  return (
    <header
      ref={headerRef}
      className={searching ? "v2-topbar is-searching" : "v2-topbar"}
    >
      <span className="v2-brand" aria-hidden="true">
        <svg viewBox="0 0 16 16" fill="none">
          <path
            d="M3.2 3.4 8 12.6l4.8-9.2"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="12.4" cy="4.2" r="1.15" fill="currentColor" />
        </svg>
      </span>
      <div className="v2-board-id">
        <h1>
          {boardIcon ? (
            <span className="v2-board-icon" data-role="v2-board-icon">
              {boardIcon}
            </span>
          ) : null}
          {boardIcon ? " " : null}
          {boardName}
        </h1>
        {live ? (
          <span className="v2-live-flag" title="Live board — updates as agents work">
            <i aria-hidden="true" />
            Live
          </span>
        ) : null}
      </div>
      <span className="v2-spacer" />
      <div className={hasValue ? "v2-search has-value" : "v2-search"}>
        <Search aria-hidden="true" className="v2-ic v2-ic-sm" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          placeholder="Search tasks…"
          autoComplete="off"
          spellCheck={false}
          aria-label="Search tasks"
          onChange={(event) => onQueryChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            if (query.length > 0) {
              onClearSearch();
            } else if (searching) {
              setSearching(false);
              inputRef.current?.blur();
            } else {
              inputRef.current?.blur();
            }
          }}
        />
        <button
          type="button"
          className="v2-search-clear"
          aria-label="Clear search"
          onClick={() => {
            onClearSearch();
            inputRef.current?.focus();
          }}
        >
          <X aria-hidden="true" className="v2-ic v2-ic-sm" />
        </button>
        <kbd>⌘K</kbd>
      </div>
      <IconButton
        className="v2-mobile-search"
        label="Search tasks"
        onClick={() => {
          pendingFocus.current = true;
          setSearching(true);
        }}
      >
        <Search aria-hidden="true" className="v2-ic" />
      </IconButton>
      <div
        className="v2-avatars"
        role="group"
        aria-label="People on this board"
      >
        {users.slice(0, 4).map((user) => (
          <Avatar
            key={user.id}
            name={
              user.id === currentUserId
                ? `${user.name} (you)`
                : user.name
            }
            initials={user.initials}
            tone={user.tone}
          />
        ))}
      </div>
      {extraActions}
      {onSettings ? (
        <IconButton label="Board settings" onClick={onSettings}>
          <Settings aria-hidden="true" className="v2-ic" />
        </IconButton>
      ) : null}
      <IconButton
        label={
          theme === "dark" ? "Switch to light theme" : "Switch to dark theme"
        }
        title="Toggle theme"
        onClick={onToggleTheme}
      >
        {theme === "dark" ? (
          <Sun aria-hidden="true" className="v2-ic" />
        ) : (
          <Moon aria-hidden="true" className="v2-ic" />
        )}
      </IconButton>
      <Button
        variant="primary"
        className="v2-new-task"
        aria-label="New task"
        icon={<Plus aria-hidden="true" className="v2-ic" />}
        onClick={onNewTask}
      >
        <span className="v2-new-task-label">New task</span>
      </Button>
    </header>
  );
}

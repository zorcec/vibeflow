import React from "react";
import { Search, Settings, X, ChevronRight, Menu } from "lucide-react";
import { VibeflowIcon } from "../../VibeflowIcon";
import { Button, Input } from "../../primitives";
import { HeaderActionButton } from "./shared/HeaderActionButton";
import { WatchingBadge } from "./WatchingBadge";
import type { WatchingSubscriber } from "./subscriber-types";
import { AgentFrontDoorChip } from "./AgentFrontDoorChip";
import type { FrontDoorAgent } from "./AgentFrontDoorChip";
import { getTagColors } from "../tag-colors";

interface WatchingConfig {
  /** Board-specific subscribers route (local vs hosted differ). */
  endpoint: string;
  /** Click an agent row → open its stream chat (the host renders it). */
  onOpenChat?: (subscriber: WatchingSubscriber) => void;
  /** Hosted board: `X-Vibeflow-Scope`; local board: none. */
  headers?: Record<string, string>;
}

interface Props {
  projectName: string;
  projectIcon?: string;
  missingProjectIconStyle?: "initial" | "vibeflow";
  searchQuery: string;
  filterTags?: string[];
  allTags?: string[];
  onToggleTag?: (tag: string) => void;
  isLoading?: boolean;
  backHref?: string;
  backLabel?: string;
  onSearchChange: (q: string) => void;
  onSettings: () => void;
  extraActions?: React.ReactNode;
  /** Show the Watching badge when the host provides the registry route. */
  watching?: WatchingConfig;
  /**
   * The board's front door (ADR-0008 item 5). When present the header shows ONE
   * chip for that agent instead of the Watching list; when absent nothing changes,
   * so a board with no orchestrator keeps today's behaviour exactly.
   *
   * The chip renders what it is given and never derives a role from presence.
   */
  frontDoor?: FrontDoorAgent;
  /** Open the front door's chat. The host owns the panel; the header owns the door. */
  onOpenFrontDoor?: (agent: FrontDoorAgent) => void;
  taskSummary: string;
}

export function Header({
  projectName,
  projectIcon,
  missingProjectIconStyle = "initial",
  searchQuery,
  isLoading,
  filterTags,
  allTags,
  onToggleTag,
  backHref,
  backLabel,
  onSearchChange,
  onSettings,
  extraActions,
  watching,
  frontDoor,
  onOpenFrontDoor,
  taskSummary,
}: Props) {
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [dropdownIdx, setDropdownIdx] = React.useState(0);
  // `mobileMenuOpen` drives a CLASS, but the two classes are made exclusive by a
  // media query rather than by state: rotating an iPad (or resizing a window)
  // past 768px with the menu open left the container on `.kb-mobile-menu`, whose
  // base rule is `display: none` at every width — Members, `? shortcuts` and
  // Settings vanished on desktop with `aria-expanded="true"` on a hidden
  // trigger (ticket 45a8e57c review).
  React.useEffect(() => {
    if (!mobileMenuOpen || typeof window === "undefined" || !window.matchMedia) return;
    const desktop = window.matchMedia("(min-width: 768px)");
    const close = () => {
      if (desktop.matches) setMobileMenuOpen(false);
    };
    close();
    desktop.addEventListener("change", close);
    return () => desktop.removeEventListener("change", close);
  }, [mobileMenuOpen]);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const dropdownRef = React.useRef<HTMLDivElement>(null);

  // Detect `#query` at end of search string to show tag picker dropdown
  const hashMatch = searchQuery.match(/(?:^|\s)#(\S*)$/);
  const hashQuery = hashMatch ? hashMatch[1] : null;

  const activeFilterTags = filterTags ?? [];
  const availableTags = (allTags ?? []).filter(
    (t) => !activeFilterTags.includes(t),
  );
  const dropdownTags =
    hashQuery === null
      ? []
      : availableTags.filter((t) =>
          t.toLowerCase().includes(hashQuery.toLowerCase()),
        );

  // Reset keyboard index when dropdown list changes
  React.useEffect(() => {
    setDropdownIdx(0);
  }, [dropdownTags.length]);

  function selectTag(tag: string) {
    // Strip the trailing `#query` fragment (and any preceding space) from the text input
    const cleaned = searchQuery.replace(/\s*#\S*$/, "");
    onSearchChange(cleaned);
    onToggleTag?.(tag);
    inputRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    // Backspace with empty input removes the last active filter tag
    if (
      e.key === "Backspace" &&
      searchQuery === "" &&
      activeFilterTags.length > 0
    ) {
      e.preventDefault();
      onToggleTag?.(activeFilterTags[activeFilterTags.length - 1]);
      return;
    }
    if (hashQuery === null || dropdownTags.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setDropdownIdx((i) => Math.min(i + 1, dropdownTags.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setDropdownIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (dropdownTags[dropdownIdx]) selectTag(dropdownTags[dropdownIdx]);
    } else if (e.key === "Escape") {
      const cleaned = searchQuery.replace(/\s*#\S*$/, "");
      onSearchChange(cleaned);
    }
  }

  const normalizedProjectIcon = (projectIcon ?? "").trim();
  const displayProjectName = projectName
    ? projectName.charAt(0).toUpperCase() + projectName.slice(1)
    : "Vibeflow Board";

  const hasContent = searchQuery || activeFilterTags.length > 0;

  return (
    <header className="kb-header px-5 py-3 flex items-center gap-3 border-b border-border flex-shrink-0">
      {/* Project identity */}
      <div className="kb-header-identity flex items-center gap-3 flex-shrink-0">
        {backHref && (
          <>
            <a
              id="header-back-link"
              href={backHref}
              className="text-xs text-text-muted hover:text-text transition-colors no-underline"
              style={{ textDecoration: "none", fontWeight: 500 }}
            >
              {backLabel ?? "Back"}
            </a>
            <ChevronRight className="w-3 h-3 text-slate-600 flex-shrink-0" />
          </>
        )}
        <div
          className="flex-shrink-0"
          style={{
            width: 32,
            height: 32,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            ...(normalizedProjectIcon ? { fontSize: 20 } : undefined),
          }}
        >
          {normalizedProjectIcon ? (
            normalizedProjectIcon
          ) : missingProjectIconStyle === "vibeflow" ? (
            <VibeflowIcon size={32} />
          ) : (
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                flexShrink: 0,
                background:
                  "linear-gradient(135deg, var(--t-border-strong) 0%, var(--t-border) 100%)",
                border: "1px solid rgba(37,99,235,0.3)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 13,
                fontWeight: 700,
                color: "var(--t-chip-blue-200)",
                letterSpacing: "-0.01em",
              }}
              title={displayProjectName}
            >
              {displayProjectName.charAt(0).toUpperCase()}
            </div>
          )}
        </div>
        <div>
          <div className="flex items-center gap-2">
            <h1
              id="header-project-name"
              className="text-sm font-semibold text-text leading-tight"
            >
              {displayProjectName}
            </h1>
          </div>
          {/* `kb-header-summary` is a hook for the mobile block in kanban.css:
              10px monospace is fine on a desk and unreadable on a phone. */}
          <p className="kb-header-summary text-[10px] font-mono mt-0.5 text-text-faint">
            {taskSummary}
            {isLoading && (
              <span
                id="header-loading-indicator"
                className="inline-block ml-1.5 w-1 h-1 rounded-full bg-status-progress"
                style={{
                  animation: "pulse-live 1.4s ease-in-out infinite",
                  verticalAlign: "middle",
                }}
              />
            )}
          </p>
        </div>
      </div>

      {/* Token search + # tag picker */}
      <div className="kb-header-search flex-1 flex justify-center px-4">
        <div className="relative w-full max-w-sm">
          {/* Token input container */}
          <div
            className="kb-search-field flex flex-wrap items-center gap-1 w-full min-h-[30px] rounded-lg px-2 py-1 cursor-text transition-colors"
            onClick={() => inputRef.current?.focus()}
          >
            <Search
              className="w-3.5 h-3.5 flex-shrink-0 mr-0.5 text-text-faint"
            />

            {/* Active tag chips */}
            {activeFilterTags.map((tag) => {
              const { bg, text, border } = getTagColors(tag);
              return (
                <span
                  key={tag}
                  style={{
                    background: bg,
                    color: text,
                    border: `1px solid ${border}`,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 3,
                    padding: "1px 7px",
                    borderRadius: 100,
                    fontSize: 11,
                    fontWeight: 500,
                    whiteSpace: "nowrap",
                  }}
                >
                  {tag}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleTag?.(tag);
                    }}
                    style={{
                      background: "none",
                      border: "none",
                      cursor: "pointer",
                      padding: 0,
                      lineHeight: 1,
                      color: "inherit",
                      opacity: 0.7,
                      display: "flex",
                    }}
                  >
                    <X style={{ width: 9, height: 9 }} />
                  </button>
                </span>
              );
            })}

            {/* Text input — Input primitive (P13.2). `p-0` neutralises the
                primitive's px-3/py-1.5 so the chip row keeps its exact
                geometry; `kb-search-input` keeps the token colours (the
                unlayered kanban.css rule outranks the utility tier). */}
            <Input
              ref={inputRef}
              id="global-search"
              aria-label="Search tasks"
              type="text"
              placeholder={
                activeFilterTags.length === 0
                  ? "Search… or type #tag"
                  : "#tag or search…"
              }
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              onKeyDown={handleKeyDown}
              className="flex-1 min-w-[100px] bg-transparent border-none p-0 outline-none text-xs kb-search-input"
              autoComplete="off"
              spellCheck={false}
            />

            {/* Clear button */}
            {hasContent && (
              <button
                id="global-search-clear"
                onClick={() => {
                  onSearchChange("");
                  activeFilterTags.forEach((t) => onToggleTag?.(t));
                }}
                className="kb-search-clear transition-colors flex-shrink-0 flex"
                title="Clear search and tag filters"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* # tag dropdown */}
          {hashQuery !== null && dropdownTags.length > 0 && (
            <div
              ref={dropdownRef}
              style={{
                position: "absolute",
                top: "calc(100% + 4px)",
                left: 0,
                right: 0,
                background: "var(--t-card)",
                border: "1px solid var(--t-border-strong)",
                borderRadius: 8,
                boxShadow: "0 8px 24px rgba(0,0,0,0.3)",
                zIndex: 50,
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  padding: "5px 10px",
                  fontSize: 10,
                  textTransform: "uppercase",
                  letterSpacing: "0.06em",
                  color: "var(--t-text-body)",
                  borderBottom: "1px solid var(--t-border)",
                }}
              >
                Tags
              </div>
              {dropdownTags.map((tag, i) => {
                const { bg, text, border } = getTagColors(tag);
                return (
                  <button
                    key={tag}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectTag(tag);
                    }}
                    onMouseEnter={() => setDropdownIdx(i)}
                    style={{
                      width: "100%",
                      textAlign: "left",
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "7px 12px",
                      background: i === dropdownIdx ? "var(--t-hover)" : "none",
                      border: "none",
                      cursor: "pointer",
                    }}
                  >
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: "50%",
                        background: text,
                        flexShrink: 0,
                      }}
                    />
                    <span
                      style={{ fontSize: 12, color: "var(--t-text-muted)" }}
                    >
                      {tag}
                    </span>
                    <span
                      style={{
                        marginLeft: "auto",
                        display: "inline-flex",
                        alignItems: "center",
                        padding: "1px 7px",
                        borderRadius: 100,
                        fontSize: 10,
                        background: bg,
                        color: text,
                        border: `1px solid ${border}`,
                      }}
                    >
                      tag
                    </span>
                  </button>
                );
              })}
              <div
                style={{
                  padding: "5px 10px",
                  fontSize: 10,
                  color: "var(--t-text-body)",
                  borderTop: "1px solid var(--t-border)",
                }}
              >
                ↑↓ navigate · Enter select · Esc close
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Actions */}
      <div className="kb-header-actions flex items-center gap-2 flex-shrink-0">
        {/* The Watching badge lives OUTSIDE the collapsing desktop-actions
            group: it must stay visible (and unclipped) at <=767px, where the
            rest of the actions move into the menu. */}
        {/* The front door is a DECISION, so it is rendered from a prop and not
            inferred from who happens to be streaming. With no front door the
            Watching badge is exactly what it was before this feature. */}
        {frontDoor ? (
          <AgentFrontDoorChip
            agent={frontDoor}
            {...(onOpenFrontDoor ? { onOpen: onOpenFrontDoor } : {})}
          />
        ) : (
          watching && (
            <WatchingBadge
              endpoint={watching.endpoint}
              headers={watching.headers}
              {...(watching.onOpenChat ? { onOpenChat: watching.onOpenChat } : {})}
            />
          )
        )}
        <div
          // `id` is what aria-controls on the trigger points at. It was missing,
          // so the reference dangled in every state (ticket 45a8e57c).
          id="kb-header-actions-menu"
          className={`${mobileMenuOpen ? "kb-mobile-menu" : "kb-header-desktop-actions"} flex items-center gap-2`}
          // A bare <div> maps to aria role `generic`, which must not be named:
          // axe reports `aria-prohibited-attr`. `role="group"` is the cheapest
          // legal host for the label the tests already query.
          role="group"
          aria-label={mobileMenuOpen ? "Board actions" : undefined}
        >
          {extraActions}
          <HeaderActionButton
            id="header-shortcuts-hint"
            title="Click to see keyboard shortcuts"
            // Close the phone menu when one of ITS items is chosen. This used to
            // live on the container, which also fired for `extraActions` (the
            // web app's Members button) and could unmount a child popover's own
            // anchor (ticket 45a8e57c review).
            onClick={() => {
              setShortcutsOpen(true);
              if (mobileMenuOpen) setMobileMenuOpen(false);
            }}
            label="? shortcuts"
          />
          <HeaderActionButton
            id="btn-settings"
            title="Settings"
            onClick={() => {
              onSettings?.();
              if (mobileMenuOpen) setMobileMenuOpen(false);
            }}
            icon={<Settings className="w-3.5 h-3.5" />}
          />
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="kb-mobile-menu-trigger"
          aria-label="Open board menu"
          aria-expanded={mobileMenuOpen}
          aria-controls="kb-header-actions-menu"
          onClick={() => setMobileMenuOpen((open) => !open)}
        >
          <Menu className="w-4 h-4" />
        </Button>

      </div>

      {/* MOBILE-KANBAN M1 (ticket k2x2agpos66jpsggi1owj1er): mount point for
          the phone lane toggle. KanbanBoard — the component that owns lane
          state — portals the lane pills into this slot at <=767px, so the
          toggle lives in the sticky header on both consuming surfaces with
          no host wiring. kanban.css hides the slot at every width by default
          and reveals it in the narrow block; `:empty` keeps it invisible
          whenever no board has portaled into it. */}
      <div
        id="kb-lane-pills"
        className="kb-lane-pills"
        role="group"
        aria-label="Switch lane"
      />

      {/* Keyboard Shortcuts modal */}
      {shortcutsOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "var(--t-overlay-scrim)",
            backdropFilter: "blur(8px)",
            WebkitBackdropFilter: "blur(8px)",
            zIndex: 200,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
          onClick={() => setShortcutsOpen(false)}
        >
          <div
            id="shortcuts-modal"
            style={{
              background: "var(--t-card)",
              border: "1px solid var(--t-border-strong)",
              borderRadius: 14,
              padding: "20px 24px",
              minWidth: 320,
              maxWidth: 420,
              boxShadow: "var(--t-shadow-lg)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 16,
              }}
            >
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: "var(--t-text)",
                }}
              >
                Keyboard Shortcuts
              </span>
              <button
                onClick={() => setShortcutsOpen(false)}
                style={{
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  color: "var(--t-text-faint)",
                  padding: 2,
                }}
              >
                <X style={{ width: 14, height: 14 }} />
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {[
                ["Alt+N", "Open new task panel"],
                ["Esc", "Close panel / modal"],
                ["?", "Show this shortcuts overlay"],
                ["Alt+F", "Focus task search"],
              ].map(([key, desc]) => (
                <div
                  key={key}
                  style={{ display: "flex", alignItems: "center", gap: 12 }}
                >
                  <kbd
                    style={{
                      fontSize: 10,
                      fontFamily: "monospace",
                      background: "var(--t-surface)",
                      border: "1px solid var(--t-border-faint)",
                      borderRadius: 4,
                      padding: "2px 7px",
                      color: "var(--t-text-sub)",
                      flexShrink: 0,
                    }}
                  >
                    {key}
                  </kbd>
                  <span style={{ fontSize: 12, color: "var(--t-text-muted)" }}>
                    {desc}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </header>
  );
}

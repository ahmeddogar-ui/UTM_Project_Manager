'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, ProjectItem } from '@/lib/store';
import { Search, FolderOpen, Folder, CornerDownRight, X } from 'lucide-react';

interface MoveItemDialogProps {
  item: ProjectItem;
  onClose: () => void;
}

interface Destination {
  key: string;
  label: string;
  /** How deep to indent. 0 is a project. */
  depth: number;
  projectId: string;
  itemId: string | null;
  /** The path shown under the name, so two subprojects called "Design" are
   *  told apart by where they live rather than by guesswork. */
  path: string;
  isCurrent: boolean;
}

/**
 * "Where should this go?" — a picker, not a drag.
 *
 * Dragging inside a nested tree is the obvious design and the wrong one here:
 * the destination is frequently in a different project, off-screen, several
 * levels deep, and a mis-drop silently re-homes an entire subtree. A list you
 * can search and read is faster for anything past the first level, works from
 * the keyboard, and lets each destination state plainly whether it is legal.
 *
 * Illegal destinations are not shown at all rather than shown and refused:
 * the item itself and everything beneath it, which is the one move that would
 * corrupt the tree. The database enforces the same rule; this spares the user
 * from meeting it as an error.
 */
export function MoveItemDialog({ item, onClose }: MoveItemDialogProps) {
  const { projects, projectItems, moveProjectItem, canEditEntity } = useApp();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Everything beneath the item, which it cannot be moved into.
  const forbidden = useMemo(() => {
    const out = new Set<string>([item.id]);
    const walk = (parentId: string) => {
      for (const child of projectItems) {
        if (child.parentItemId === parentId && !out.has(child.id)) {
          out.add(child.id);
          walk(child.id);
        }
      }
    };
    walk(item.id);
    return out;
  }, [item.id, projectItems]);

  const destinations = useMemo<Destination[]>(() => {
    const out: Destination[] = [];

    const childrenOf = (projectId: string, parentItemId: string | null) =>
      projectItems
        .filter(i => i.rootProjectId === projectId && (i.parentItemId ?? null) === parentItemId)
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

    const walk = (projectId: string, parentItemId: string | null, depth: number, path: string) => {
      for (const child of childrenOf(projectId, parentItemId)) {
        if (forbidden.has(child.id)) continue;
        const name = child.name || 'Untitled';
        out.push({
          key: `item:${child.id}`,
          label: name,
          depth,
          projectId,
          itemId: child.id,
          path,
          isCurrent: (item.parentItemId ?? null) === child.id,
        });
        walk(projectId, child.id, depth + 1, `${path} / ${name}`);
      }
    };

    for (const project of [...projects].sort((a, b) => (a.name || '').localeCompare(b.name || ''))) {
      const projectName = project.name || project.id;
      out.push({
        key: `project:${project.id}`,
        label: projectName,
        depth: 0,
        projectId: project.id,
        itemId: null,
        path: 'Top level',
        isCurrent: item.parentItemId === null && item.rootProjectId === project.id,
      });
      walk(project.id, null, 1, projectName);
    }

    return out;
  }, [projects, projectItems, forbidden, item.parentItemId, item.rootProjectId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Only offer destinations this person may actually write into. A list of
    // places that will refuse you is worse than a short list.
    const writable = destinations.filter(d =>
      d.itemId ? canEditEntity('subproject', d.itemId) : canEditEntity('project', d.projectId)
    );
    if (!q) return writable;
    return writable.filter(d =>
      d.label.toLowerCase().includes(q) || d.path.toLowerCase().includes(q)
    );
  }, [destinations, query, canEditEntity]);

  useEffect(() => { setActiveIndex(0); }, [query]);

  const commit = async (destination: Destination) => {
    if (destination.isCurrent || busy) return;
    setBusy(true);
    setError(null);
    const result = await moveProjectItem(
      item.id,
      destination.itemId,
      destination.itemId ? null : destination.projectId,
    );
    setBusy(false);
    if (result.error) setError(result.error);
    else onClose();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex(i => Math.min(i + 1, filtered.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(i => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[activeIndex];
      if (target) void commit(target);
    }
  };

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  return (
    <>
      <div className="mv-scrim" onClick={onClose} />
      <div className="mv-dialog" role="dialog" aria-label={`Move ${item.name || 'subproject'}`}>
        <header className="mv-head">
          <div>
            <p className="mv-eyebrow">Move</p>
            <h2 className="mv-title">{item.name || 'Untitled subproject'}</h2>
          </div>
          <button type="button" onClick={onClose} className="btn-icon" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="mv-search">
          <Search className="w-3.5 h-3.5" style={{ color: '#9ca3af' }} />
          <input
            ref={inputRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search projects and subprojects"
            className="mv-search-input"
            aria-label="Search destinations"
          />
        </div>

        <div className="mv-list" ref={listRef}>
          {filtered.length === 0 ? (
            <p className="mv-none">
              {query ? 'Nothing matches that.' : 'There is nowhere else you can move this.'}
            </p>
          ) : (
            filtered.map((d, index) => (
              <button
                key={d.key}
                type="button"
                data-active={index === activeIndex}
                disabled={d.isCurrent || busy}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => commit(d)}
                className={`mv-option${index === activeIndex ? ' mv-option-active' : ''}${d.isCurrent ? ' mv-option-current' : ''}`}
                style={{ paddingLeft: 10 + d.depth * 16 }}
              >
                {d.depth === 0
                  ? <FolderOpen className="w-3.5 h-3.5 mv-icon" />
                  : <CornerDownRight className="w-3.5 h-3.5 mv-icon" />}
                <span className="mv-option-text">
                  <span className="mv-option-label">{d.label}</span>
                  <span className="mv-option-path">{d.path}</span>
                </span>
                {d.isCurrent && <span className="mv-here">Currently here</span>}
              </button>
            ))
          )}
        </div>

        {error && <p className="mv-error">{error}</p>}

        <footer className="mv-foot">
          <Folder className="w-3.5 h-3.5" style={{ color: '#d1d5db' }} />
          <span>Everything inside it moves too.</span>
        </footer>
      </div>
    </>
  );
}

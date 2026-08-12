'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import { TaskComposer, TaskComposerHandle } from './TaskComposer';
import { TaskRow } from './TaskRow';
import { MyTask, isDone } from './types';

export interface TaskSection {
  key: string;
  title: string;
  /** Detail page for the parent, if there is one. */
  href: string | null;
  tasks: MyTask[];
  /** May this person put a new task in here? Also governs whether a task may
   *  be dragged INTO the section, which is the same permission. */
  canAdd: boolean;
  addPlaceholder: string;
}

interface TaskListViewProps {
  sections: TaskSection[];
  onCreate: (sectionKey: string, title: string) => Promise<boolean>;
  onToggle: (task: MyTask) => void;
  onOpen: (task: MyTask) => void;
  onReorder: (sectionKey: string, orderedIds: string[]) => void;
  onMoveToSection: (task: MyTask, sectionKey: string) => void;
  selectedId?: string | null;
  /** Focused by the page-level "n" shortcut. */
  composerRef?: React.Ref<TaskComposerHandle>;
}

/**
 * The list.
 *
 * Two behaviours here are worth more than they look:
 *
 * 1. **Completed tasks settle before they move.** Ticking a row does not yank
 *    it out from under the cursor -- it stays where it is for one beat, struck
 *    through, and only then joins the collapsed Completed group. Without that
 *    pause, checking three things off in a row means chasing a list that
 *    reflows under you between clicks. `settling` records which bucket a row
 *    should stay in until its animation finishes.
 *
 * 2. **Dragging across sections moves the task.** Sections are the events and
 *    projects the person works in, so dropping a row into another one is the
 *    natural "move this to that list" gesture. Sections the person cannot write
 *    to refuse the drop outright rather than accepting it and losing to RLS.
 */
export function TaskListView({
  sections, onCreate, onToggle, onOpen, onReorder, onMoveToSection, selectedId, composerRef,
}: TaskListViewProps) {
  const router = useRouter();
  const [settling, setSettling] = useState<Record<string, 'active' | 'completed'>>({});
  const [showCompleted, setShowCompleted] = useState(false);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const handleToggle = (task: MyTask) => {
    const stayIn = isDone(task) ? 'completed' : 'active';
    setSettling(s => ({ ...s, [task.id]: stayIn }));
    clearTimeout(timers.current[task.id]);
    timers.current[task.id] = setTimeout(() => {
      setSettling(s => {
        const next = { ...s };
        delete next[task.id];
        return next;
      });
    }, 420);
    onToggle(task);
  };

  const bucketOf = (t: MyTask): 'active' | 'completed' =>
    settling[t.id] ?? (isDone(t) ? 'completed' : 'active');

  const completed = useMemo(
    () => sections.flatMap(s => s.tasks).filter(t => bucketOf(t) === 'completed'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sections, settling],
  );

  const handleDragEnd = (result: DropResult) => {
    const { destination, source, draggableId } = result;
    if (!destination) return;

    const from = sections.find(s => s.key === source.droppableId);
    const task = from?.tasks.find(t => t.id === draggableId);
    if (!task) return;

    if (destination.droppableId !== source.droppableId) {
      onMoveToSection(task, destination.droppableId);
      return;
    }
    if (destination.index === source.index) return;

    const active = from!.tasks.filter(t => bucketOf(t) === 'active');
    const ids = active.map(t => t.id);
    const [moved] = ids.splice(source.index, 1);
    ids.splice(destination.index, 0, moved);
    onReorder(from!.key, ids);
  };

  const anythingAtAll = sections.some(s => s.tasks.length > 0);

  return (
    <DragDropContext onDragEnd={handleDragEnd}>
      <div className="mw-list">
        {sections.map((section, sectionIndex) => {
          const active = section.tasks.filter(t => bucketOf(t) === 'active');
          // A section with no tasks left and nowhere to add is noise; the
          // primary list is the exception, because it is where the cursor
          // waits and it must not vanish when the last task is done.
          if (active.length === 0 && !section.canAdd && sectionIndex !== 0) return null;

          return (
            <section key={section.key} className="mw-section">
              {section.title && (
                <div className="mw-section-head">
                  {section.href ? (
                    <button type="button" className="mw-section-title-link" onClick={() => router.push(section.href!)}>
                      {section.title}
                    </button>
                  ) : (
                    <span className="mw-section-title">{section.title}</span>
                  )}
                  {active.length > 0 && <span className="mw-count">{active.length}</span>}
                </div>
              )}

              {section.canAdd && sectionIndex === 0 && (
                <TaskComposer
                  ref={composerRef}
                  onCreate={title => onCreate(section.key, title)}
                  placeholder={section.addPlaceholder}
                />
              )}

              <Droppable droppableId={section.key} isDropDisabled={!section.canAdd}>
                {(dropProvided, dropSnapshot) => (
                  <div
                    ref={dropProvided.innerRef}
                    {...dropProvided.droppableProps}
                    className={`mw-drop${dropSnapshot.isDraggingOver ? ' mw-drop-over' : ''}`}
                  >
                    {active.map((task, index) => (
                      <Draggable key={task.id} draggableId={task.id} index={index}>
                        {(dragProvided, dragSnapshot) => (
                          <TaskRow
                            task={task}
                            selected={selectedId === task.id}
                            onToggle={handleToggle}
                            onOpen={onOpen}
                            dragProvided={dragProvided}
                            dragSnapshot={dragSnapshot}
                          />
                        )}
                      </Draggable>
                    ))}
                    {dropProvided.placeholder}
                  </div>
                )}
              </Droppable>

              {section.canAdd && sectionIndex !== 0 && (
                <TaskComposer
                  onCreate={title => onCreate(section.key, title)}
                  placeholder={section.addPlaceholder}
                />
              )}
            </section>
          );
        })}

        {!anythingAtAll && (
          <p className="mw-empty">Nothing on your plate. Type above to add the first thing.</p>
        )}

        {completed.length > 0 && (
          <section className="mw-section mw-completed">
            <button
              type="button"
              className="mw-section-head mw-completed-head"
              onClick={() => setShowCompleted(v => !v)}
              aria-expanded={showCompleted}
            >
              <ChevronRight className={`w-3.5 h-3.5 mw-caret${showCompleted ? ' mw-caret-open' : ''}`} />
              <span className="mw-section-title">Completed</span>
              <span className="mw-count">{completed.length}</span>
            </button>
            {showCompleted && (
              <div className="mw-drop">
                {completed.map(task => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    showParent
                    selected={selectedId === task.id}
                    onToggle={handleToggle}
                    onOpen={onOpen}
                  />
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </DragDropContext>
  );
}

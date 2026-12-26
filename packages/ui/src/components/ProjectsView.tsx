import { FolderOpen, Plus, BookOpen, Image, FileText, Clock } from 'lucide-react';
import { Button } from 'react-aria-components';
import { TooltipButton } from './TooltipButton';
import type { ProjectInfo } from '../lib/tauri';

interface ProjectsViewProps {
  projects: ProjectInfo[];
  projectsDir: string;
  onSelectDirectory: () => void;
  onOpenProject: (path: string) => void;
  onCreateProject: () => void;
}

export function ProjectsView({
  projects,
  projectsDir,
  onSelectDirectory,
  onOpenProject,
  onCreateProject,
}: ProjectsViewProps) {
  return (
    <div className="max-w-6xl mx-auto p-6 w-full">
      <h2 className="text-2xl font-bold text-text-primary mb-6">Your Photobooks</h2>

      {/* Toolbar */}
      <div className="flex items-center gap-3 mb-4 flex-wrap">
        <Button
          onPress={onSelectDirectory}
          className="flex items-center gap-2 px-4 h-10 bg-bg-elevated border border-border-light rounded-lg text-sm text-text-primary cursor-pointer hover:bg-border-light transition-colors"
        >
          <FolderOpen size={18} />
          <span>{projectsDir ? 'Change Directory' : 'Select Projects Directory'}</span>
        </Button>
        {projectsDir && (
          <Button
            onPress={onCreateProject}
            className="flex items-center gap-2 px-4 h-10 bg-accent border border-accent rounded-lg text-sm text-white font-medium cursor-pointer hover:bg-accent-hover transition-colors"
          >
            <Plus size={18} />
            <span>New Photobook</span>
          </Button>
        )}
      </div>

      {/* Current directory */}
      {projectsDir && (
        <div className="flex items-center gap-2 text-sm text-text-muted mb-6">
          <FolderOpen size={16} />
          <span className="font-mono text-xs">{projectsDir}</span>
        </div>
      )}

      {/* Empty state */}
      {projects.length === 0 && projectsDir && (
        <div className="text-center py-16 text-text-secondary">
          <BookOpen size={48} className="mx-auto mb-4 opacity-30" />
          <p className="text-lg mb-2">No photobook projects found.</p>
          <p className="text-sm text-text-muted">Click "New Photobook" to create your first one!</p>
        </div>
      )}

      {/* Project grid */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4">
        {projects.map((p) => (
          <TooltipButton
            key={p.path}
            onPress={() => onOpenProject(p.path)}
            className="flex flex-col items-start p-5 bg-bg-secondary border border-border rounded-xl cursor-pointer text-left hover:border-accent transition-colors group"
          >
            <BookOpen
              size={32}
              className="text-text-muted group-hover:text-accent transition-colors mb-3"
            />
            <h3 className="text-base font-semibold text-text-primary mb-2">{p.title}</h3>
            <div className="flex items-center gap-4 text-sm text-text-secondary mb-1">
              <span className="flex items-center gap-1.5">
                <Image size={14} />
                {p.photo_count} photos
              </span>
              <span className="flex items-center gap-1.5">
                <FileText size={14} />
                {p.page_count} pages
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-text-muted">
              <Clock size={12} />
              {formatDate(p.modified)}
            </div>
          </TooltipButton>
        ))}
      </div>
    </div>
  );
}

function formatDate(dateStr: string): string {
  if (!dateStr) return 'Unknown';
  try {
    return new Date(dateStr).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

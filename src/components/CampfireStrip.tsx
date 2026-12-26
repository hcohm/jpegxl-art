import React from 'react';
import { Flame, Star, X } from 'lucide-react';
import type { StudioDocument } from '../engine/types';
import { formatBytes } from './treeUtils';

export interface CampfireEntry {
  id: string;
  title: string;
  doc: StudioDocument;
  thumbnailUrl: string;
  byteLength: number | null;
  starred: boolean;
  createdAt: number;
}

interface CampfireStripProps {
  campfires: CampfireEntry[];
  activeCampfireId: string | null;
  onDropCampfire: () => void;
  onSelectCampfire: (entry: CampfireEntry) => void;
  onToggleStar: (id: string) => void;
  onRemoveCampfire: (id: string) => void;
}

export const CampfireStrip: React.FC<CampfireStripProps> = ({
  campfires,
  activeCampfireId,
  onDropCampfire,
  onSelectCampfire,
  onToggleStar,
  onRemoveCampfire,
}) => {
  return (
    <footer className="campfire-strip" aria-label="Campfire breadcrumb trail">
      <div className="campfire-label-col">
        <button
          type="button"
          className="btn btn-sm btn-accent-amber"
          onClick={onDropCampfire}
          title="Save a non-destructive visual snapshot to return to anytime"
        >
          <Flame size={12} />
          + Drop Campfire
        </button>
        <span className="campfire-count">{campfires.length} saved</span>
      </div>

      <div className="campfire-scroll">
        {campfires.map((entry) => {
          const isActive = entry.id === activeCampfireId;
          return (
            <div
              key={entry.id}
              className={`campfire-card ${isActive ? 'active' : ''} ${entry.starred ? 'starred' : ''}`}
            >
              <button
                type="button"
                className="campfire-card-main"
                onClick={() => onSelectCampfire(entry)}
                title={`Jump back to "${entry.title}" and re-sense its Live Nerves`}
              >
                <img
                  src={entry.thumbnailUrl}
                  alt={entry.title}
                  width={44}
                  height={44}
                  className="campfire-thumb"
                />
                <div className="campfire-meta">
                  <span className="campfire-title">{entry.title}</span>
                  <span className="campfire-bytes">
                    {entry.byteLength !== null ? `${formatBytes(entry.byteLength)}` : 'snapshot'}
                  </span>
                </div>
              </button>

              <div className="campfire-card-actions">
                <button
                  type="button"
                  className={`campfire-mini-btn ${entry.starred ? 'star-on' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleStar(entry.id);
                  }}
                  title={entry.starred ? 'Unstar (allow eviction)' : 'Star (never evict)'}
                  aria-label={entry.starred ? 'Unstar campfire' : 'Star campfire'}
                >
                  <Star size={10} fill={entry.starred ? 'currentColor' : 'none'} />
                </button>
                {!entry.starred && campfires.length > 1 && (
                  <button
                    type="button"
                    className="campfire-mini-btn danger"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveCampfire(entry.id);
                    }}
                    title="Remove snapshot"
                    aria-label="Remove campfire"
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </footer>
  );
};

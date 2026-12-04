import React from 'react';
import { AlertCircle, Film, Image as ImageIcon } from 'lucide-react';
import type { SampleFileItem } from '../types';

interface MediaThumbnailProps {
  file: SampleFileItem;
  imgClassName?: string;
}

/**
 * Unified thumbnail renderer for images, videos, and failed items.
 * Never shows a red warning icon for valid video files.
 */
export const MediaThumbnail: React.FC<MediaThumbnailProps> = ({
  file,
  imgClassName = 'max-w-full max-h-full object-contain',
}) => {
  const isVideo = file.mediaType === 'video' || file.detectedType === 'Video';
  const imgSrc = file.proxyThumbnail || file.thumbnail;

  if (file.status === 'failed') {
    return (
      <div className="w-11 h-11 rounded-lg bg-red-500/10 border border-red-500/30 flex items-center justify-center shrink-0">
        <AlertCircle className="w-4 h-4 text-red-400" />
      </div>
    );
  }

  if (isVideo) {
    return (
      <div className="w-11 h-11 rounded-lg bg-gradient-to-br from-sky-500/15 to-violet-500/20 border border-sky-500/35 flex flex-col items-center justify-center shrink-0">
        <Film className="w-4 h-4 text-sky-300" />
        <span className="text-[8px] font-mono-tabular uppercase tracking-wider text-sky-200/90 leading-none mt-0.5">
          VID
        </span>
      </div>
    );
  }

  if (imgSrc) {
    return (
      <div className="w-11 h-11 rounded-lg bg-[#090E1A] border border-slate-700/70 p-0.5 flex items-center justify-center overflow-hidden shrink-0">
        <img src={imgSrc} alt={file.fileName} className={imgClassName} />
      </div>
    );
  }

  return (
    <div className="w-11 h-11 rounded-lg bg-[#090E1A] border border-slate-700/70 flex items-center justify-center shrink-0">
      <ImageIcon className="w-4 h-4 text-slate-400" />
    </div>
  );
};

import React from 'react';

interface SkillTagProps {
  skill: string;
  className?: string;
}

export const SkillTag: React.FC<SkillTagProps> = ({ skill, className = '' }) => {
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#fafaf8] border border-[#e8e7e2] text-[#555958] ${className}`}
    >
      {skill.trim()}
    </span>
  );
};


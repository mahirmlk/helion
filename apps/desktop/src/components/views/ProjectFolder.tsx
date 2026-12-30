import { useId } from 'react';

export function ProjectFolder({ size = 76 }: { size?: number }) {
  const id = useId().replaceAll(':', '');
  return (
    <svg
      width={size}
      height={Math.round(size * 0.86)}
      viewBox="0 0 112 96"
      aria-hidden="true"
      className="project-folder"
    >
      <defs>
        <linearGradient id={`${id}back`} x2="0" y2="1">
          <stop stopColor="#83a5ff" />
          <stop offset=".18" stopColor="#526fc6" />
          <stop offset="1" stopColor="#324fad" />
        </linearGradient>
        <linearGradient id={`${id}front`} x2="0.14" y2="1">
          <stop stopColor="#acc9ff" />
          <stop offset=".11" stopColor="#87adff" />
          <stop offset=".83" stopColor="#6289f5" />
          <stop offset="1" stopColor="#587ce5" />
        </linearGradient>
        <linearGradient id={`${id}edge`} x2="0" y2="1">
          <stop stopColor="#e4edff" />
          <stop offset="1" stopColor="#6c94ff" />
        </linearGradient>
      </defs>
      <path
        fill={`url(#${id}back)`}
        d="M3 21Q3 6 18 6h20c9 0 12 9 22 9h33q15 0 15 15v42q0 14-15 14H18Q3 86 3 71Z"
      />
      <path fill="#a2bafa" d="M8 36q0-14 14-14h68q13 0 13 14v30H8Z" />
      <path fill="#edf3ff" d="M8 40q0-14 14-14h68q13 0 13 14v30H8Z" />
      <path
        fill={`url(#${id}front)`}
        stroke={`url(#${id}edge)`}
        strokeWidth="1.2"
        d="M2 45q-.7-15 15-15h78q15.7 0 15 15l-2 31q-1 14-15 14H19Q5 90 4 76Z"
      />
      <path d="M9 79q3 8 13 8h68q10 0 13-8" stroke="#acc9ff" strokeOpacity=".4" fill="none" />
    </svg>
  );
}

export function Engine({ layers }: { layers: string[] }) {
  return (
    <svg className="engine" viewBox="0 0 484 358" aria-hidden="true">
      <defs>
        <g id="board" strokeLinejoin="round">
          <path d="M-150 0v11L0 86l150-75V0" fill="#1a518b" />
          <path d="M0 75v11l150-75V0" fill="#102e59" />
          <path d="M0-75 150 0 0 75-150 0Z" fill="currentColor" />
          <path d="M0-67 134 0 0 67-134 0Z" fill="none" strokeOpacity=".5" />
          {[-1, 1].map((sign) => (
            <g key={sign} transform={`scale(${sign} 1)`}>
              <path d="M14 27v17l20 10M26 20l18 9v8l17 4M48 16l30 15M55 10h22l21 11M55 4h37l20-10M43-11l25-13h10" fill="none" strokeOpacity=".65" />
              <path d="M20 72v-6l54-27v6Z" fill="#d4ebff" strokeDasharray="3 3" />
              {[34, 61, 78, 98, 112].map((x, i) => <circle key={x} cx={x} cy={[54, 41, 31, 21, -6][i]} r="2" fill="#fff8df" />)}
              <circle cx="120" r="4" fill="#f8f5e7" />
            </g>
          ))}
          <path d="M-60 0v-8l60-30 60 30v8L0 30Z" fill="#1a518b" />
          <path d="M-60-8 0-38 60-8 0 22Z" fill="#102e59" />
        </g>
      </defs>
      <g stroke="#102e59" fill="none" strokeWidth="1.25">
        <path d="M26 259 177 184 328 259 177 334Z" fill="#c1d9f5" stroke="none" />
        <path d="M26 259 177 184 328 259 177 334Z" strokeDasharray="3 6" transform="translate(0 10)" />
        {layers.map((name, i) => (
          <g key={name} className="tier" data-layer={name} transform={`translate(177 ${90 + i * 40})`}>
            <path d="M145 0h42" strokeDasharray="3 3" />
            <circle cx="187" r="3" fill="currentColor" />
            <text x="198" y="5" fill="#102e59" stroke="none" fontSize="15">{name}</text>
            <use href="#board" />
            {i === 0 && <path d="m-24 -17 17 9-17 9m22 0 19 9" stroke="#acd9ff" strokeWidth="4" strokeLinecap="round" />}
          </g>
        )).reverse()}
      </g>
    </svg>
  );
}

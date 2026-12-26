export function ModelRoute({ local }: { local: boolean }) {
  const id = local ? 'local' : 'hosted';
  const route = local ? 'M139 130C139 18 256 18 256 130' : 'M103 128Q143 31 251 69';

  return (
    <svg className="route" viewBox="0 0 400 200" aria-hidden="true">
      <defs>
        <linearGradient id={id + '-sky'} x2="0" y2="1">
          <stop stopColor={local ? '#9ed3ea' : '#89bdf0'} />
          <stop offset="1" stopColor="#fff7de" />
        </linearGradient>
        <g id={id + '-tree'}>
          <path d="M0 0v-25" stroke="#173d3b" strokeWidth="3" />
          <path d="M0-82Q-22-4 0-12Q22-4 0-82" fill="#215d50" />
          <path d="M0-82Q22-4 0-12" fill="#123e36" />
        </g>
      </defs>
      <path d="M0 200V65Q0 0 64 0H336Q400 0 400 65V200Z" fill={'url(#' + id + '-sky)'} />
      <path d="M0 71q15-10 27-6 20-44 45-9 17-5 26 9l56 8Z M258 36l52-7q7-11 20-5 15-20 32-7l10 9Z" fill="#fffdf2" opacity=".84"/>
      <path d="M0 135 64 89 105 119 144 95 196 137 308 83 343 111 400 86V180H0" fill="#87b6d1" />
      <path d="M0 129Q78 97 178 150Q285 97 400 118V190H0" fill="#548da9" />
      <path d="M0 143Q87 120 250 161Q350 120 400 129V200H0Z" fill="#81b58a" />
      <path d="M0 178Q102 120 211 164L400 141V200H0" fill="#c3d98a" />
      <path d={route} fill="none" stroke="#174961" strokeDasharray="4 5" />
      <path className="packet" d={route} pathLength="100" fill="none" stroke="#0f3345" strokeWidth="7" strokeLinecap="round" strokeDasharray="1 99" />
      <g transform={local ? 'translate(86 91)' : 'translate(50 91)'} stroke="#153747" strokeWidth="2.5" strokeLinejoin="round">
        <rect x="4" width="98" height="66" rx="6" fill="#fff8e6" />
        <rect x="11" y="7" width="84" height="52" rx="2" fill="#153747" />
        <path d="m22 20 9 7-9 7M37 34h13" fill="none" stroke="#ffca79" strokeWidth="4" />
        <path d="M-6 66h118l-7 7H1Z" fill="#e5edf0" />
      </g>
      {local ? (
        <g stroke="#153747" strokeWidth="2.5">
          {[0,1,2].map((i) => (
            <g key={i} transform={`translate(217 ${93 + 24 * i})`}>
              <rect width="80" height="22" rx="4" fill="#fff8e6" />
              <path d="M14 8v6m6-6v6m6-6v6" />
              <circle cx="66" cy="11" r="4" fill="#79d699" />
            </g>
          ))}
          <path d="M188 147q13 27 29 0" fill="none" />
        </g>
      ) : (
        <g stroke="#153747" strokeWidth="2.5" strokeLinejoin="round">
          <path d="M240 94a20 20 0 0 1-3-40 32 32 0 0 1 61-7q24-4 28 16a16 16 0 0 1-3 31Z" fill="#fffaf0" />
          <path d="m265 57-10 10 10 10m24-20 10 10-10 10m-8-25-8 29" fill="none" />
          <path d="M281 94v47" strokeDasharray="3 4" />
          <path d="M249 163v-46h64v46h-15v-18a17 17 0 0 0-34 0v18Z" fill="#fff3cf" />
          <path d="M243 112h76v8h-76z" fill="#ffcb86" />
        </g>
      )}
      <use href={'#' + id + '-tree'} x="34" y="172" />
      <use href={'#' + id + '-tree'} x="353" y="161" />
      <use href={'#' + id + '-tree'} x="376" y="177" />
      <path d="M0 152q69 13 122 48H0M400 141q-109 36-220 59h220" fill="#326d51" />
      <path d="M0 170q62 11 87 30H0M400 162q-61 27-129 38h129" fill="#173f37" />
    </svg>
  );
}

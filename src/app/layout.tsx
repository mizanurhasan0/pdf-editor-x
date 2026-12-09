import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'PDF Editor X', template: '%s | PDF Editor X' },
  applicationName: 'PDF Editor X',
  icons: { icon: '/icon.svg' },
  description: 'A private, local-first PDF editor that runs entirely in your browser.',
};

const themeScript = `(function(){try{var t=localStorage.getItem('pdfstudio-theme');var d=t?t==='dark':window.matchMedia('(prefers-color-scheme: dark)').matches;if(d)document.documentElement.classList.add('dark');}catch(e){}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}

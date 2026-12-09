// Static export-ийн root HTML (зөвхөн Node-д, build үед ажиллана — browser API ✖).
// PWA: manifest, theme-color, iOS «Add to Home Screen» meta, Service Worker бүртгэл (A08-1).
import { ScrollViewStyleReset, useServerDocumentContext } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

import { SW_INLINE_SCRIPT } from '@/offline/register';

export default function Root({ children }: PropsWithChildren) {
  const { htmlAttributes, bodyAttributes, headNodes, bodyNodes } = useServerDocumentContext();
  return (
    <html lang="mn" {...htmlAttributes}>
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no, viewport-fit=cover" />
        <meta name="description" content="Кемпийн өрөө бүртгэл" />
        <meta name="robots" content="noindex,nofollow" />
        <meta name="theme-color" content="#1E6FD9" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="Өрөө бүртгэл" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <ScrollViewStyleReset />
        {/* SW-г bundle-аас өмнө, _layout-аас хамааралгүй бүртгэнэ; UI талын шинэчлэлийн мэдэгдэл → registerServiceWorker() */}
        <script dangerouslySetInnerHTML={{ __html: SW_INLINE_SCRIPT }} />
        {headNodes}
      </head>
      <body {...bodyAttributes}>
        {children}
        {bodyNodes}
      </body>
    </html>
  );
}

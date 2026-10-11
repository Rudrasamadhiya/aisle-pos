import "./globals.css";

export const metadata = { title: "Aisle Shopper API" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" data-surface="shop">
      <body className="min-h-dvh font-sans antialiased">{children}</body>
    </html>
  );
}

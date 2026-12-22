# Inventaire des gîtes

Appli web (une seule page) pour l'inventaire, les contrôles, le stock et la boutique déco des gîtes des Remparts.

- Hébergement : GitHub Pages (ce dépôt).
- Données : Supabase, projet « gites ». Table `public.inv_docs` (`col`, `id`, `data` jsonb). Photos dans le bucket privé `inventaire`.
- Accès : compte e-mail + mot de passe (Supabase Auth). Le rôle vient de `public.inv_membres` : `admin`, `personnel` ou `lecture`. Un compte absent de cette table ne voit rien.

## Fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | La page : styles et règles de sécurité (Content-Security-Policy). |
| `app.js` | Le code de l'appli (sorti de `index.html` le 22/12/2026, sans autre changement). |
| `inv-supa.js` | Le pont vers Supabase : connexion, données en direct, photos, téléchargements. Il remplace `claude.use(...)` de l'artifact. |
| `vendor/supabase-2.110.0.js` | Bibliothèque Supabase (copie locale, version fixe). |
| `vendor/jspdf-4.2.1.umd.min.js` | Création du PDF (copie locale, chargée au clic seulement). |
| `_headers` | En-têtes de sécurité (lus par Cloudflare Pages). |
| `qrcode.js` | Génération des QR codes. |

## Sécurité

- La page n'accepte que les scripts de ce dépôt : pas de `<script>` écrit dans `index.html`, pas de `onclick="…"`, pas de bibliothèque chargée d'un autre site.
- Texte venant de la base : toujours `esc(...)` avant de l'écrire dans la page.
- Après un changement de `app.js` ou `inv-supa.js`, augmenter le numéro `?v=` dans `index.html`.

## Analyse IA

L'analyse IA ne tourne pas dans cette appli. Elle ne démarre jamais toute seule.
Les emplacements à analyser ont `scan = 'a_analyser'`. L'analyse se lance depuis Claude, par Sacha.
Claude lit les photos, compte les objets, puis écrit `scan = 'a_valider'` et `propositions` dans l'emplacement (fonction `public.inv_maj`). On valide ensuite dans l'appli, comme avant.

## Ajouter une personne

1. Supabase → Authentication → Users → Add user → Create new user (cocher « Auto Confirm User »).
2. Ajouter son e-mail dans `public.inv_membres` avec son rôle.

## Hébergement

- GitHub Pages : https://road2steeve.github.io/inventaire-gites/ (à garder actif)
- Cloudflare Pages : https://inventaire-gites.pages.dev/ (branche de production : main)

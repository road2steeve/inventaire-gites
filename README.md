# Inventaire des gîtes

Appli web (une seule page) pour l'inventaire, les contrôles, le stock et la boutique déco des gîtes des Remparts.

- Hébergement : GitHub Pages (ce dépôt).
- Données : Supabase, projet « gites ». Table `public.inv_docs` (`col`, `id`, `data` jsonb). Photos dans le bucket privé `inventaire`.
- Accès : compte e-mail + mot de passe (Supabase Auth). Le rôle vient de `public.inv_membres` : `admin`, `personnel` ou `lecture`. Un compte absent de cette table ne voit rien.

## Fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | L'appli (reprise de l'artifact Claude, presque sans changement). |
| `inv-supa.js` | Le pont vers Supabase : connexion, données en direct, photos, téléchargements. Il remplace `claude.use(...)` de l'artifact. |
| `vendor/supabase-2.110.0.js` | Bibliothèque Supabase (copie locale, version fixe). |
| `qrcode.js` | Génération des QR codes. |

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

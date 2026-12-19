---
title: Rapport Complet — Guide d'Architecture des Données
history:
  - version: "1.0"
    date: "2024-02-01"
    author: "Yves"
    changes: "Création initiale du document"
  - version: "1.1"
    date: "2024-05-10"
    author: "Yves"
    changes: "Ajout des sections statistiques et gouvernance"
  - version: "1.2"
    date: "2024-09-22"
    author: "Yves"
    changes: "Révision complète, ajout des exemples de code"
---

# Introduction

Ce document décrit l'architecture complète du système de gestion des données de l'organisation, les règles de gouvernance associées, ainsi que les conventions de nommage utilisées à travers l'ensemble des dictionnaires. Il a été conçu pour servir de référence unique aux équipes techniques, aux analystes de risque et aux auditeurs internes.

L'objectif principal est de garantir une traçabilité complète de chaque donnée, depuis sa capture jusqu'à son utilisation dans les modèles réglementaires. Ce principe est au cœur des exigences BCBS 239 et de la norme SR 11-7, qui imposent une gouvernance rigoureuse des données utilisées dans les processus de gestion des risques.

Ce rapport couvre notamment :

- Les principes généraux de gouvernance des données
- Les conventions de nommage et de documentation
- Les formules statistiques utilisées pour le contrôle qualité
- Un exemple détaillé de dictionnaire de données
- Les procédures de validation et de revue

## Contexte réglementaire

Depuis la crise financière de 2008, les régulateurs ont considérablement renforcé leurs exigences en matière de qualité et de gouvernance des données. Le cadre BCBS 239, publié par le Comité de Bâle sur le contrôle bancaire, établit quatorze principes couvrant la gouvernance, l'architecture des données, l'exactitude, l'exhaustivité et la rapidité de communication des risques.

De la même manière, la directive SR 11-7 de la Réserve fédérale américaine encadre la gestion du risque de modèle, en insistant particulièrement sur la validation indépendante et la documentation exhaustive des hypothèses sous-jacentes à chaque modèle.

> La qualité d'un modèle ne peut jamais dépasser la qualité des données qui l'alimentent. Une gouvernance des données défaillante se traduit inévitablement par un risque de modèle accru.

# Gouvernance des données

## Rôles et responsabilités

La gouvernance des données repose sur une répartition claire des responsabilités entre plusieurs acteurs :

1. **Le propriétaire de la donnée (Data Owner)** — responsable de la définition métier et de la qualité globale d'un domaine de données.
2. **L'administrateur technique (Data Steward)** — responsable de l'implémentation technique et de la maintenance des dictionnaires.
3. **Le comité de gouvernance** — valide les évolutions structurantes et arbitre les conflits de définition entre domaines.
4. **Les utilisateurs métier** — consomment les données et signalent les anomalies constatées.

Chaque table du dictionnaire doit avoir un propriétaire identifié. Cette règle n'est pas négociable : une table sans propriétaire est considérée comme orpheline et doit être traitée en priorité lors des revues trimestrielles.

## Cycle de vie d'une donnée

- [x] Capture de la donnée source
- [x] Validation du format et des contraintes
- [x] Intégration dans le dictionnaire de référence
- [ ] Revue par le comité de gouvernance
- [ ] Publication dans l'environnement de production
- [ ] Archivage après fin de vie

Le cycle complet est généralement documenté dans le fichier `Documents/Change_Log.md` de chaque dictionnaire, avec un historique détaillé des modifications apportées à chaque table.

## Convention de nommage

Table: Conventions de nommage par type d'objet

| Type d'objet | Convention | Exemple |
|---|---|---|
| Table | snake_case, pluriel | `customer_accounts` |
| Variable | snake_case, singulier | `account_balance` |
| Clé primaire | suffixe `_id` | `customer_id` |
| Mapping/Enum | suffixe `_type` ou `_status` | `account_status` |
| Table cachée | suffixe `_` | `internal_cache_` |

Le non-respect de ces conventions lors d'une revue de code entraîne systématiquement une demande de correction avant fusion.

# Contrôle qualité statistique

## Indicateurs de complétude

Le taux de complétude d'une variable $v$ au sein d'une table de $n$ lignes se calcule ainsi :

$$
\text{Complétude}(v) = \frac{n - \text{nombre de valeurs manquantes}}{n} \times 100
$$

Un seuil minimal de complétude de 95% est exigé pour toute variable utilisée dans un modèle réglementaire. En dessous de ce seuil, une investigation doit être déclenchée avant toute utilisation[^1].

## Détection des valeurs aberrantes

Pour une variable continue $x$, on calcule classiquement le score $z$ de chaque observation $x_i$ :

$$
z_i = \frac{x_i - \bar{x}}{\sigma}
$$

où $\bar{x}$ est la moyenne de l'échantillon et $\sigma$ son écart-type. Une observation est généralement considérée comme aberrante lorsque $|z_i| > 3$.

Pour des distributions asymétriques, on préfère souvent l'écart interquartile :

$$
\text{IQR} = Q_3 - Q_1
$$

avec les bornes acceptables définies par $[Q_1 - 1.5 \times \text{IQR},\ Q_3 + 1.5 \times \text{IQR}]$.

## Cohérence inter-tables

La cohérence référentielle entre deux tables liées par une relation de clé étrangère[^2] doit être vérifiée à chaque chargement. Le taux d'orphelins (lignes filles sans parent correspondant) se définit par :

$$
\tau_{\text{orphelins}} = \frac{\text{lignes filles sans correspondance}}{\text{total des lignes filles}}
$$

Ce taux doit rester strictement inférieur à 0.1% dans un environnement de production stable.

# Exemple de dictionnaire

Voici un extrait représentatif de la syntaxe `.rd` utilisée pour définir une table de transactions :

```sas
TABLE transactions {
  id integer [PK]
  account_id integer
  amount float
  currency varchar
  transaction_date date
  status varchar
}

enum transactions.status {
  pending: En attente de validation
  settled: Réglée
  rejected: Rejetée [note: "Nécessite une revue manuelle"]
}

ref: transactions.account_id > accounts.id
```

Une fois ce fichier `.rd` ajouté au dictionnaire, la table `transactions` devient immédiatement visible dans l'explorateur, avec son mapping de statuts associé — consultable directement via [[transactions.status]] sans quitter cette documentation.

## Procédure de validation

La validation d'une nouvelle table suit toujours les mêmes étapes :

1. Dépôt du fichier `.rd` dans le dossier du dictionnaire concerné
2. Exécution de `f4data.refreshAll` pour recharger les définitions
3. Vérification visuelle dans l'explorateur de tables
4. Revue croisée par un second membre de l'équipe
5. Documentation des règles métier dans `Tables/<NOM_TABLE>.md`

Cette procédure s'applique aussi bien aux dictionnaires internes qu'aux dictionnaires partagés avec des équipes partenaires.

# Conclusion

La rigueur apportée à la documentation des données constitue un investissement qui se rentabilise rapidement : elle réduit le temps d'onboarding des nouveaux arrivants, limite les erreurs d'interprétation entre équipes, et facilite grandement les audits réglementaires.

Pour toute question relative à ce document, se référer au [dépôt du projet](https://github.com/yves0003/f4data) ou contacter directement le comité de gouvernance des données.


[^1]: Cette investigation doit être tracée dans l'outil de suivi des incidents qualité, avec un délai de résolution maximal de dix jours ouvrés.
[^2]: Voir la section [[accounts]] pour la définition complète de la table parente.

# TravelBuddy: Software Requirements Specification

Goa Travel Planning and Companion Application · Version 1.2 · Requirements Draft · Nov 25, 2026 · @Roydon

## Document control

Version 1.2 adds user usernames and profile images, and updates the live-trip real-time transport to native WebSockets.

| Item | Description |
| --- | --- |
| Document title | Software Requirements Specification: TravelBuddy |
| Version | 1.2 |
| Status | Requirements Draft (revised) |
| Date | 25 November 2026 |
| Project | TravelBuddy |
| Purpose | Define the functional and non-functional requirements of the application. |
| Scope | Goa-focused travel planning, itinerary management, live trips, recommendations, and user reviews. |

### Revision history

| Version | Date | Summary |
| --- | --- | --- |
| 1.0 | 23 November 2026 | First requirements draft. |
| 1.1 | 24 November 2026 | Revised category and interest model, live location streaming, removal of the in-app administration role, and proposed resolutions for open issues. |
| 1.2 | 25 November 2026 | Added unique usernames and profile images for users (FR-104 to FR-106, AC-025) and standardized real-time live-trip streaming on native WebSockets with REST fallback (revised FR-096, Section 4.5). |

### Changes in version 1.2

- **Accounts and profiles (3.1, 3.9, 4.4, 5.5):** Users now have a unique `username` and an optional profile image. Added FR-104, FR-105, FR-106, and AC-025. Revised FR-001, FR-006, and FR-088.
- **Real-time transport (3.7, 4.5):** Standardized live-trip streaming on native WebSockets (`wss://`) with first-message ticket authentication and REST fallback when WebSockets are unavailable. Revised FR-096 and Section 4.5.

No earlier identifier was reused or removed. New requirements take the next free number in each series, so existing test and design links stay valid.

## 1. Introduction

### 1.1 Purpose

This Software Requirements Specification (SRS) defines the requirements for TravelBuddy, a travel planning and companion application focused on destinations within Goa. It describes the intended system capabilities, users, operating constraints, functional requirements, non-functional requirements, data requirements, business rules, and acceptance criteria. It is intended to guide design, development, testing, and validation.

### 1.2 Project Overview

TravelBuddy helps users discover places in Goa, create personalized itineraries, save and modify travel plans, navigate during trips, discover nearby alternatives, and share experiences through ratings, reviews, and photographs. It uses structured place data and a recommendation algorithm. It does not generate itineraries using an AI system.

Personalization starts with the traveller choosing broad groups, such as Historical or Food, and then specific interests inside those groups, such as Fort or Cafe. During a live trip, the device streams the user's live position to the server over a WebSocket connection, which uses it to detect arrivals and to find nearby places. The position is held only in memory and is never stored.

### 1.3 Intended Audience

- Project owner and stakeholders
- Developers and software designers
- Database designers
- Testers and quality assurance personnel
- Future maintainers and contributors

### 1.4 Definitions and Abbreviations

| Term | Definition |
| --- | --- |
| POI | Point of Interest; a destination or place that a user may visit. |
| Itinerary | A travel plan consisting of one or more days and ordered destinations. |
| Live trip | An active trip session in which location and progress are tracked. |
| Broad group (group) | The top level of the category system, such as Historical, Food, or Nature. Travellers choose groups first. |
| Specific type | A category inside a group, such as Fort or Cafe. |
| Category | A descriptive classification of what a place is. Categories have two levels: a broad group and a specific type. |
| Interest | A specific preference chosen by the user inside a selected group. Each interest belongs to one group. |
| Group-only place | A place that matches a selected group but none of the selected interests. |
| GPS | Global Positioning System or device location service used to estimate user location. |
| Live position | The user's most recent device location, sent to the server during a live trip. |
| Real-time connection | A persistent native WebSocket (`wss://`) connection between the device and the server, used during a live trip. |
| Radius | A geographical distance constraint used to filter or select destinations. |
| Road distance | Distance measured along a road route, distinct from straight-line distance. |
| Visit detection | Determining that a user has arrived at a planned destination based on location. |
| Arrival radius | The distance from a destination within which a user counts as having arrived. |
| External rating | Rating information obtained from a source outside TravelBuddy and supplied with the place dataset. |
| TravelBuddy rating | Rating submitted by TravelBuddy users. |

### 1.5 References

- TravelBuddy System Architecture (companion document). It describes how these requirements are realized and is not required reading for this SRS.
- No external standards are mandated by this draft.

## 2. Overall Description

### 2.1 Product Perspective

TravelBuddy is a standalone travel companion application whose initial geographic scope is Goa, India. It provides place discovery, itinerary generation and management, map-based exploration, live trip progress, nearby alternatives, and community-generated reviews and photographs.

### 2.2 Product Objectives

- Help users discover destinations relevant to their personal interests.
- Generate practical itineraries that balance destination quality and geographical efficiency.
- Support single-day and multi-day trips.
- Allow users to customize and retain itineraries.
- Support users while travelling through maps and location-based trip progress.
- Offer nearby alternatives when a user wishes to change plans.
- Build a useful community dataset of ratings, reviews, and photographs.
- Respect privacy by never storing a user's live position.

### 2.3 Scope

**In scope**

- User registration, authentication, and account management (including unique username and profile image).
- Goa POI database and place discovery.
- Two-level place categories (broad groups and specific types) and user interests chosen inside groups.
- Personalized itinerary generation.
- Itinerary saving, editing, and deletion.
- Interactive maps and route information.
- GPS-supported live trips with live position streaming over WebSockets, server-side visit detection, and manual progress controls.
- Nearby alternative recommendations during live trips.
- User ratings, text reviews, and photo uploads.

**Out of scope**

- AI-generated itineraries or conversational AI travel planning.
- Flight, hotel, or transport booking.
- Restaurant reservation management.
- Payments and financial transactions.
- Group itinerary collaboration.
- Social networking, following, or messaging.
- Travel planning outside Goa in the initial release.
- User-configurable transportation mode or travel pace as itinerary-generation inputs.
- An in-app administration interface. Place data is maintained by the development team through controlled data loads.
- Fetching external ratings while the application is running. External ratings are supplied with the place dataset.
- Storing or replaying a user's location history.

### 2.4 User Classes

| User class | Description | Typical capabilities |
| --- | --- | --- |
| Registered traveller | Person using TravelBuddy to plan and experience trips. | Discover places, generate and manage itineraries, start trips, view alternatives, submit reviews, manage profile. |
| Content contributor | Registered user who contributes reviews and photographs. | Submit, edit, and delete their own permitted content. |
| Data maintainer | Member of the development team who maintains the place dataset. Not a user of the application. | Load and correct places, categories, interests, external ratings, and scoring configuration through controlled, versioned data loads. |

### 2.5 Operating Environment

The application is an installable web application intended to be usable on modern web-capable devices, including mobile devices. Features requiring location, maps, or photo uploads depend on device and browser permissions and available connectivity. Browsers may limit location updates when the screen is locked or the app is in the background. Detailed supported platforms and versions remain to be specified.

### 2.6 Assumptions and Dependencies

- Users have a device capable of accessing the application and, for live trips, providing location.
- Users grant location permission when they want GPS-supported features.
- The user's network allows a persistent WebSocket (`wss://`) connection during live trips; REST endpoints provide fallback control if WebSockets are blocked.
- Mapping and routing services may be required for maps, road distances, and travel-time estimates.
- The POI dataset, including category and interest assignments and external ratings, will be curated and loaded by the development team with reasonable accuracy.
- External ratings and review data may be unavailable, incomplete, or subject to source restrictions.
- Itinerary quality depends on the completeness and accuracy of POI data and user preferences.
- Network connectivity is generally available; offline functionality is not specified in this release.

## 3. Functional Requirements

Each requirement has a unique identifier and shall be testable. Requirements revised or added in versions 1.1 and 1.2 are listed in the revision history.

### 3.1 Authentication and Account Management

| ID | Requirement |
| --- | --- |
| FR-001 | The system shall allow a user to register using an email address, password, unique username, and display name. |
| FR-002 | The system shall allow a registered user to sign in using email and password. |
| FR-003 | The system shall support sign-in through Google authentication. |
| FR-004 | The system shall require authentication for itinerary generation and for saving user-specific data. |
| FR-005 | The system shall allow an authenticated user to sign out. |
| FR-006 | The system shall allow users to manage their account information, including display name, username, and profile image. |
| FR-007 | The system shall associate a user's itineraries, preferences, reviews, and trip records with that user. |
| FR-104 | Each user shall have a unique, case-insensitive username. Users shall supply a username on email registration (or receive a generated unique username on first Google sign-in) and may change it later, subject to uniqueness validation. |
| FR-105 | Users shall be able to upload, update, and remove a profile image from their profile settings. Uploaded profile images shall undergo file-type, size, and safety validation and metadata stripping before publication. |
| FR-106 | User reviews shall display the author's display name, username, and profile image where available. |

### 3.2 Place Database and Place Discovery

| ID | Requirement |
| --- | --- |
| FR-008 | The system shall maintain a database of Points of Interest located within Goa. |
| FR-009 | Each place shall have a unique identifier. |
| FR-010 | Each place shall have geographic coordinates. |
| FR-011 | Each place may have a name, description, address, locality, photos, categories, interests, ratings, review counts, opening hours, and additional metadata. |
| FR-012 | The system shall allow users to browse and view place details, including opening status on place summaries when opening hours are available. |
| FR-013 | The system shall display available place photos, descriptions, ratings, opening hours, and reviews. |
| FR-014 | The system shall allow users to discover places geographically. |
| FR-015 | The system shall support retrieving places within a specified geographical area or distance. |
| FR-016 | The system shall support geographical distance calculations based on place coordinates. |

### 3.3 Categories and Interests

Categories describe what a place is. Interests describe what a traveller chooses. Both use two levels: a broad group, then specific types inside it. Appendix A lists the catalogue.

| ID | Requirement |
| --- | --- |
| FR-017 | The system shall maintain a hierarchical category system describing what places are, organised as broad groups that contain specific types. |
| FR-018 | A place shall be associated with one or more categories where applicable. |
| FR-019 | The category hierarchy shall support parent and child categories. The initial release uses two levels (group and specific type), and the structure shall allow further levels without redesign. |
| FR-020 | The system shall maintain a user-interest system separate from place categories. Each interest shall belong to one broad group. |
| FR-021 | Users shall be able to select multiple broad groups and multiple interests when planning an itinerary. |
| FR-022 | Interests shall be offered for selection inside the broad groups the user has chosen. |
| FR-023 | Places shall be associated with one or more relevant interests where applicable. |
| FR-024 | The recommendation process shall give a match on a selected interest more weight than a match on a selected broad group alone, so that other places in the same group rank lower. |
| FR-025 | The category and interest lists shall be capable of expansion and maintenance. |
| FR-099 | The system shall first ask the user to select one or more broad groups, and then present only the specific interests that belong to the selected groups. |
| FR-100 | The system shall allow a user to select a group without selecting any of its interests. This shall mean any place in that group, and those places shall count as interest matches at a reduced weight (proposed starting value: 60 percent of the interest weight). |
| FR-101 | Group-only places shall be used only after places that match a selected interest, to fill remaining stops, and shall be limited to a configurable share of all stops (proposed starting value: 25 percent). |
| FR-102 | The system shall store the groups and interests the user selected together with the itinerary. |
| FR-103 | The system shall show, for each itinerary stop, the reason it was selected, such as the matched interest. |

### 3.4 Itinerary Generation

| ID | Requirement |
| --- | --- |
| FR-026 | The system shall allow a user to specify a starting location. |
| FR-027 | The system shall allow a user to specify an itinerary start date. |
| FR-028 | The system shall allow a user to specify the number of itinerary days. |
| FR-029 | The system shall allow a user to select multiple broad groups and, inside them, multiple interests, as described in Section 3.3. |
| FR-030 | The system shall allow a user to specify a maximum geographical travel distance or radius. |
| FR-031 | The system shall generate a personalized itinerary from the supplied inputs. |
| FR-032 | The system shall support single-day and multi-day itineraries. |
| FR-033 | An itinerary shall contain one or more days, each with an ordered list of destinations. |
| FR-034 | The itinerary-generation process shall consider interest match (with specific interests weighted above broad groups), place quality, ratings, review counts, geographical proximity, and travel practicality. |
| FR-035 | The itinerary-generation process may use review content as a quality or relevance signal. |
| FR-036 | The itinerary-generation process shall consider the user's geographical constraint. |
| FR-037 | The itinerary-generation process shall consider road distance and estimated travel time when ordering destinations, where routing information is available. |
| FR-038 | The system shall attempt to avoid unnecessarily inefficient travel between selected destinations. |
| FR-039 | The system shall present a generated itinerary for user review. |
| FR-040 | The system shall provide relevant destination and route information where available. |

### 3.5 Itinerary Management

| ID | Requirement |
| --- | --- |
| FR-041 | Users shall be able to save generated itineraries. |
| FR-042 | Users shall be able to save multiple itineraries. |
| FR-043 | Users shall be able to view their saved itineraries. |
| FR-044 | Users shall be able to edit a saved itinerary. |
| FR-045 | Users shall be able to add destinations to an itinerary. |
| FR-046 | Users shall be able to remove destinations from an itinerary. |
| FR-047 | Users shall be able to reorder destinations. |
| FR-048 | Users shall be able to modify the destinations assigned to itinerary days when updating an itinerary. |
| FR-049 | Users shall be able to delete saved itineraries from their trips list. |
| FR-050 | The system shall display itinerary destinations geographically on a map. |
| FR-051 | The system shall display route information between itinerary destinations where available. |

### 3.6 Map and Geographical Features

| ID | Requirement |
| --- | --- |
| FR-052 | The system shall provide an interactive map in features where geographical visualization is relevant. |
| FR-053 | The map shall display relevant POIs and itinerary destinations. |
| FR-054 | The map shall display the user's starting location when applicable. |
| FR-055 | The map shall display destination sequence and routes where applicable. |
| FR-056 | The map shall display the user's current location during a live trip. |
| FR-057 | The map shall display trip progress and destination statuses during a live trip. |
| FR-058 | Users shall be able to zoom and pan the map. |
| FR-059 | Users shall be able to select map markers and view place information. |
| FR-060 | Users shall be able to discover nearby places from the map. |

### 3.7 Live Trip and Visit Tracking

| ID | Requirement |
| --- | --- |
| FR-061 | Users shall be able to start a live trip based on an itinerary. |
| FR-062 | The system shall obtain the user's current location from the device during a live trip, subject to permission, and send it to the server over a persistent WebSocket connection. |
| FR-063 | The system shall display the user's current location on the live-trip map. |
| FR-064 | The system shall display the current and upcoming destinations. |
| FR-065 | The system shall track the progress of a live trip. |
| FR-066 | The system shall automatically detect arrival at a planned destination on the server, using the streamed location, proximity, and suitable accuracy conditions. |
| FR-067 | The system shall mark a detected destination as visited. |
| FR-068 | The system shall record the visit time when a destination is marked visited. |
| FR-069 | The system shall allow users to manually mark destinations as visited. |
| FR-070 | The system shall allow users to skip destinations. |
| FR-071 | The system shall allow users to end a live trip. |
| FR-072 | The system shall retain trip progress and trip history. Trip history shall contain destination statuses and visit times only, never locations. |
| FR-073 | The live-trip map shall distinguish visited, current, upcoming, and skipped destinations. |
| FR-096 | The system shall keep a persistent native WebSocket (`wss://`) connection open during a live trip and shall reconnect automatically with backoff if it drops. If WebSocket connections are unavailable or blocked, the trip shall continue using REST controls and state synchronization. |
| FR-097 | The system shall hold only the most recent location of a live trip, in transient memory, and shall discard it when the connection closes, when the trip ends, or after an idle period (proposed: 2 minutes without an update). |

### 3.8 Dynamic Recommendations During Live Trips

| ID | Requirement |
| --- | --- |
| FR-074 | Users shall be able to request alternative destinations during a live trip. |
| FR-075 | The system shall use the user's most recent streamed location as the reference point for nearby recommendations. |
| FR-076 | The system shall search for eligible nearby POIs. |
| FR-077 | The system shall consider the user's selected groups and interests when ranking alternatives, with specific interests weighted above groups as in FR-024. |
| FR-078 | The system shall consider ratings, review counts, place quality, and geographical proximity when ranking alternatives. |
| FR-079 | The system shall display alternative destinations on a map and/or in a list. |
| FR-080 | Users shall be able to select an alternative destination. |
| FR-081 | The system shall allow a selected alternative to replace a planned stop or be added to the itinerary. |
| FR-082 | The system shall update the live itinerary and relevant route information after a destination change. |
| FR-083 | The system shall exclude already visited destinations from alternative recommendations by default. |
| FR-098 | Where GPS is unavailable or denied, the system shall allow the user to choose a reference point on the map for nearby recommendations. |

### 3.9 Reviews, Ratings, and Photos

| ID | Requirement |
| --- | --- |
| FR-084 | Users shall be able to submit ratings for places. |
| FR-085 | The rating scale shall be defined; the proposed scale is 1 to 5 stars. |
| FR-086 | Users shall be able to submit textual reviews for places. |
| FR-087 | Users shall be able to upload photographs associated with places or reviews. |
| FR-088 | Users shall be able to view reviews submitted by other users on place details, including the author's display name, username, and profile image. |
| FR-089 | Users shall be able to view photographs submitted by other users. |
| FR-090 | Users shall be able to edit their own reviews from their profile or when updating an existing review. |
| FR-091 | Users shall be able to delete their own reviews from their profile. |
| FR-092 | The system shall calculate and display aggregate TravelBuddy ratings. |
| FR-093 | The system shall maintain and display TravelBuddy review counts. |
| FR-094 | The system shall store and return external ratings separately from TravelBuddy ratings in the backend and API, while allowing the client UI to present a merged rating summary. |
| FR-095 | The system shall enforce review ownership and modification permissions. |

## 4. External Interface Requirements

### 4.1 User Interface

- The application shall provide interfaces for account access, profile management (display name, username, profile image), place discovery, itinerary input, itinerary review and editing, live trips, recommendations, and reviews.
- Itinerary input shall present broad groups first and then the interests inside the chosen groups (FR-099).
- The application shall present place details in a clear and consistent format.
- The application shall provide map and list representations where relevant.
- The application shall clearly indicate destination progress states during live trips.
- The application shall show when live location is being sent to the server, and shall let the user stop it.
- The application shall provide feedback for errors, unavailable data, and permission-related limitations.

### 4.2 Location Interface

- The system shall request device location permission before using location-dependent features.
- The system shall use available location data to support starting-location selection, nearby discovery, and live-trip tracking.
- The system shall provide a manual alternative where GPS is unavailable or denied, to the extent required for the feature. For nearby discovery this means choosing a point on the map (FR-098). For trip progress it means the manual visited and skip controls (FR-069, FR-070).

### 4.3 Map and Routing Interface

- The system shall display geographical information relevant to places and itineraries.
- The system shall present route distance and estimated travel time when available.
- The system shall distinguish straight-line geographical distance from road-route distance where both are displayed.
- Where road routing is unavailable, the system shall use an estimated distance and shall label the affected legs as estimated.

### 4.4 Photo Upload Interface

- The system shall allow users to select photographs for review uploads and profile images.
- The system shall provide feedback for upload success or failure.
- The system shall validate uploaded files according to defined file-type, size, and safety rules, and strip image metadata including EXIF GPS.

### 4.5 Real-Time Connection Interface

- The device shall open a native WebSocket (`wss://`) connection when a live trip starts, authenticating via a short-lived, single-use ticket obtained from the authenticated API. The ticket shall be sent in the first WebSocket authentication message and shall never appear in a URL or query string.
- The device shall send JSON-framed location updates (latitude, longitude, accuracy, timestamp) at a throttled rate (proposed: about every 10 seconds, less when stationary), and maintain liveness with periodic ping/pong heartbeats.
- The device shall also send requests for alternatives and manual visited or skipped updates over the WebSocket, or via REST endpoints if the WebSocket is unavailable.
- The server shall send ranked nearby results, trip state changes, and arrival notifications.
- The server shall ignore location updates whose reported accuracy is worse than a configured limit (proposed: 50 m).
- Manual progress updates shall carry an idempotency key so a repeated message does not change the trip twice.

## 5. Data Requirements

### 5.1 User Account Data

| Data item | Description | Requirement |
| --- | --- | --- |
| Unique identifier | Unique user reference | Required |
| Email | Verified or registered email address (unique, lowercase) | Required |
| Username | Unique public handle (case-insensitive, alphanumeric and underscores) | Required |
| Display name | User-facing name | Required |
| Profile image | Reference to a validated profile image upload | Optional |
| Auth providers | Password hash and/or linked Google identity | Required |

### 5.2 Place Data

The place record may include, at minimum, the following information.

| Data item | Description | Requirement |
| --- | --- | --- |
| Unique identifier | Unique place reference | Required |
| Name | Place name | Required |
| Coordinates | Latitude and longitude | Required |
| Region identifier | The region the place belongs to (Goa in this release), to support future expansion | Required |
| Description | Place information | Optional |
| Address/locality | Location description | Optional |
| Categories | One or more specific types, each inside a broad group | Required where classification is available |
| Interests | Relevant user-interest associations | Required where applicable |
| Photos | Place images | Optional |
| External rating/count | Rating and review count from an external source, supplied with the place dataset | Optional |
| TravelBuddy rating/count | Community rating and review count | Calculated and updated when a review is saved, edited, or deleted |
| Opening hours | Operating schedule | Optional |
| Active status | Whether the place is open; closed places are flagged inactive, not deleted | Required |
| Additional metadata | Place-specific information | Optional |

### 5.3 Category and Interest Data

- Categories shall have two levels, a broad group and a specific type, stored so that further levels can be added.
- Places may be associated with multiple categories, including categories in different groups.
- Each interest shall belong to one broad group.
- Places may be associated with multiple interests. In the initial release each interest corresponds to one specific type, and place-interest associations are derived from place categories when the dataset is loaded. They may be extended with interests that are not place types.
- A place-interest association may carry a strength value.
- User preference records shall identify the selected groups and, within each, the selected interests. A group with no selected interest means any place in that group.

### 5.4 Itinerary Data

- An itinerary shall identify its owner, start date, duration, starting location, and maximum distance.
- An itinerary shall store the groups and interests the user selected.
- An itinerary shall contain day records.
- Each itinerary day shall contain ordered destination stops.
- Stops may include planned visit duration, scheduled time, and route information if these are supported.
- Itinerary modifications shall be retained as the current itinerary state.

### 5.5 Live Trip Data

- A live trip shall reference the itinerary or trip plan being followed.
- A live trip shall maintain its status and relevant start and end timestamps.
- A live trip shall keep its own copy of the itinerary's stops, so replacing a stop during a trip does not change the saved itinerary.
- Each trip stop shall maintain a progress status; the trip shall maintain a version used to prevent conflicting updates.
- Visit records shall include timestamps when destinations are marked visited.
- Live location is not stored. The only location-derived data kept is the visit time of a destination (BR-019).

### 5.6 Review and Photo Data

- A review shall identify its author and place.
- A review shall contain a rating and may contain text.
- Photographs shall be associated with a place, review, or user profile.
- Review ownership shall be recorded.
- External rating data shall be distinguishable from TravelBuddy-generated rating data.

### 5.7 Configuration Data

- Recommendation weights and thresholds (Appendix B) and visit-detection settings shall be stored as configuration data that can be changed without a code release.

## 6. Business Rules

| ID | Business rule |
| --- | --- |
| BR-001 | Itinerary generation shall require an authenticated user. |
| BR-002 | A saved itinerary shall be associated with its owner. |
| BR-003 | An itinerary shall contain at least one day and ordered destinations when generated successfully. |
| BR-004 | A place may belong to multiple categories. |
| BR-005 | Place categories describe the place; user interests describe the user's preferences. |
| BR-006 | Selection of a broad group shall not by itself determine relevance. It shall add only a small weight, lower than the weight of a selected specific interest. |
| BR-007 | The recommendation process shall use specific interest associations as its main relevance signal. |
| BR-008 | Itinerary generation shall respect the user's geographical constraint, subject to the definition of that constraint. |
| BR-009 | Straight-line distance and road distance shall be treated as distinct measurements. |
| BR-010 | Road distance and travel time shall be used where available for practical itinerary ordering. |
| BR-011 | A live trip shall maintain progress status for its destinations. |
| BR-012 | Automatic visit detection shall be performed by the server and shall use defined proximity, location-accuracy, and dwell-time conditions. |
| BR-013 | A user shall be able to manually update destination progress. |
| BR-014 | Visited destinations shall be excluded from alternative recommendations by default. |
| BR-015 | A user shall only modify or delete their own reviews. |
| BR-016 | External ratings and TravelBuddy ratings shall be stored separately in the database and returned as distinct fields in the API. |
| BR-017 | Alternative destination selection shall update the active itinerary. |
| BR-018 | The system shall not rely solely on broad group membership to determine recommendation relevance. Group-only places shall act as fillers (FR-101). |
| BR-019 | Live location shall exist only transiently in memory during a live trip. It shall never be written to persistent storage, logs, analytics, or error reports. |
| BR-020 | Interests shall be offered only inside the broad groups the user has selected. |

## 7. Non-Functional Requirements

### 7.1 Performance

| ID | Requirement |
| --- | --- |
| NFR-001 | The application shall respond to user interactions within an acceptable time under normal operating conditions. |
| NFR-002 | Place discovery and itinerary generation shall complete within an acceptable time under normal operating conditions. Proposed targets at the 95th percentile: place discovery within 500 ms and an itinerary draft within 5 seconds. |
| NFR-003 | Map operations and route retrieval shall not unnecessarily block unrelated application interactions. |
| NFR-004 | Geographical and recommendation queries shall be capable of supporting an expanding POI dataset. |

### 7.2 Security

| ID | Requirement |
| --- | --- |
| NFR-005 | Passwords shall not be stored in plaintext. |
| NFR-006 | Protected operations shall require appropriate authentication and authorization. |
| NFR-007 | Users shall only be able to modify their own protected records. |
| NFR-008 | Uploaded files (review photos and profile images) shall be validated for permitted file types, sizes, and safety. |
| NFR-009 | Sensitive credentials shall not be exposed to unauthorized users. |

### 7.3 Privacy

| ID | Requirement |
| --- | --- |
| NFR-010 | Location access shall require user permission. |
| NFR-011 | The application shall inform users when location is used for relevant features. |
| NFR-012 | Precise location data shall not be persisted. Live location shall be held only as described in FR-097. |
| NFR-013 | User data shall be protected against unauthorized access. |
| NFR-030 | Live location shall be encrypted in transit between the device and the server. |
| NFR-031 | Request logs, error reports, metrics, and analytics shall not contain location coordinates. |
| NFR-032 | An automated test shall run a live trip and then confirm that no database table, cache, queue, or log holds location coordinates. |

### 7.4 Reliability and Availability

| ID | Requirement |
| --- | --- |
| NFR-014 | The system shall handle external map or routing service failures gracefully. |
| NFR-015 | The system shall provide manual trip-progress alternatives when automatic location detection is unavailable. |
| NFR-016 | Saved itineraries and reviews shall persist reliably. |
| NFR-017 | The system shall prevent inconsistent trip-progress states. |

### 7.5 Usability and Accessibility

| ID | Requirement |
| --- | --- |
| NFR-018 | The interface shall be understandable to users with varying levels of technical experience. |
| NFR-019 | Interest selection shall distinguish specific interests clearly. |
| NFR-020 | Itinerary editing shall be straightforward. |
| NFR-021 | Map controls and live-trip controls shall be usable on mobile screens. |
| NFR-022 | The application shall provide clear feedback for errors, permission issues, and unavailable information. |

### 7.6 Maintainability and Extensibility

| ID | Requirement |
| --- | --- |
| NFR-023 | Categories and interests shall be maintainable without requiring a complete redesign. |
| NFR-024 | The POI dataset shall support expansion and correction. |
| NFR-025 | Recommendation criteria shall be adjustable as the project evolves. |
| NFR-026 | The application shall be capable of expanding to other geographic regions in a future release. |

### 7.7 Location Accuracy and Battery Considerations

| ID | Requirement |
| --- | --- |
| NFR-027 | Automatic visit detection shall account for location accuracy and erroneous location readings. |
| NFR-028 | Location tracking shall avoid unnecessary updates when they are not required for trip progress. |
| NFR-029 | The system shall provide a manual visit-status option when location detection is unreliable. |

## 8. Constraints

- The initial geographic scope is Goa, India.
- The system requires a curated POI dataset for meaningful itinerary generation.
- Place data, categories, interests, and external ratings are maintained through controlled data loads. There is no in-app administration interface in this release.
- External ratings are supplied with the place dataset. The system does not call third-party rating services while running.
- Location-based features depend on device capabilities, permission, and location-service availability. Browsers may limit location updates when the screen is locked.
- Live location is held in memory only (BR-019).
- Map, routing, and sign-in features may depend on third-party service availability and permitted access.
- The application shall not use AI-generated itinerary planning in the defined scope.
- The system shall distinguish available data from missing or unverified information.

## 9. Acceptance Criteria

| ID | Acceptance criterion |
| --- | --- |
| AC-001 | A user can register, sign in, and sign out. |
| AC-002 | A user can browse places and view their details. |
| AC-003 | Place records support coordinates, multiple categories, and independent interest associations. |
| AC-004 | A user selects one or more broad groups and then selects specific interests inside those groups. Interests of groups that were not selected are not offered. |
| AC-005 | Selecting a wildlife interest ranks wildlife places above beaches that only share the Nature group, and group-only places do not exceed the configured share of stops. |
| AC-006 | A user can generate a single-day itinerary. |
| AC-007 | A user can generate a multi-day itinerary. |
| AC-008 | Generated itineraries consider selected interests and the geographical constraint. |
| AC-009 | Itinerary destinations are ordered and can be visualized on a map. |
| AC-010 | A user can save, view, edit, reorder, add, remove, and delete itineraries. |
| AC-011 | A user can start a live trip and view current location and trip progress when location permission is available. |
| AC-012 | The system can mark a destination visited through location detection when configured detection conditions are met. |
| AC-013 | A user can manually mark a destination visited or skipped. |
| AC-014 | A user can request nearby alternatives during a live trip. |
| AC-015 | A selected alternative can replace or be added to the active itinerary. |
| AC-016 | A user can submit, edit, and delete their own review. |
| AC-017 | A user can upload photographs associated with a place or review. |
| AC-018 | Backend place records and API payloads distinguish TravelBuddy ratings from external ratings; the web client presents a merged rating summary. |
| AC-019 | The application handles unavailable location or map services without losing saved itinerary data. |
| AC-020 | Protected user data cannot be modified by unauthorized users. |
| AC-021 | A user who selects a group but no interests in it receives stops from that group. |
| AC-022 | After a completed live trip, no database table, cache, queue, or log contains location coordinates. |
| AC-023 | If the WebSocket connection drops during a live trip, it reconnects automatically, trip progress is kept, and manual REST controls still work. |
| AC-024 | Each itinerary stop shows why it was selected, and a saved itinerary keeps the groups and interests the user chose. |
| AC-025 | A user has a unique username (duplicates rejected) and can upload, update, and remove a profile image; both appear on the user's profile and authored reviews. |

## 10. Open Issues and Decisions

Each item has a proposed resolution to unblock design. All remain open until the project owner confirms them.

| ID | Topic | Decision required | Proposed resolution |
| --- | --- | --- | --- |
| OI-001 | Maximum-distance interpretation | Should the user's limit be straight-line radius, road distance, or a combination? | Straight-line radius from the start point, with a road-distance check for each day. |
| OI-002 | Interest taxonomy | Finalize the interest groups and specific selectable interests. | Use the catalogue in Appendix A (11 groups, 42 types). Confirm the proposed groups and types. |
| OI-003 | Algorithm weights | Determine weights for relevance, ratings, review counts, quality, and travel efficiency. | Start with 0.45 for a selected interest and 0.10 for a selected group (Appendix B), then tune using real itineraries. |
| OI-004 | Daily itinerary limits | Define maximum or recommended destinations per day and whether visit durations are required. | 3 to 5 stops per day, with default visit durations per category. |
| OI-005 | Opening hours | Determine whether opening hours must be enforced during itinerary generation. | Treat opening hours as a soft preference in this release. |
| OI-006 | Visit detection | Define proximity threshold, accuracy threshold, dwell time, and false-positive handling. | Detected on the server: 75 m arrival radius (larger for beaches and forts), 50 m accuracy limit, 60 seconds dwell. All configurable. |
| OI-007 | Trip controls | Determine whether pause/resume is required for live trips. | Not in this release. Trips can be ended, and history is kept. |
| OI-008 | Reviews | Determine whether each user may submit one review per place or multiple reviews over time. | One review per user per place, editable. |
| OI-009 | Photo rules | Define allowed formats, file-size limits, quantity limits, and moderation requirements. | JPEG, PNG, or WebP; up to 8 MB for review photos (5 per review) and up to 5 MB for profile images. |
| OI-010 | Moderation | Determine reporting, moderation, and removal requirements for user content. | A report button flags content. A developer removes content by script until a moderation tool exists. |
| OI-011 | Location retention | Define whether location history is stored and, if so, retention and deletion rules. | Resolved by BR-019: location is never stored. It is held in memory during a trip and discarded after 2 minutes idle or on disconnect. |
| OI-012 | Offline mode | Determine whether itinerary and trip information must be available without connectivity. | Not in this release. Only the application shell is cached. |
| OI-013 | Itinerary sharing | Determine whether users may share itineraries with others. | Not in this release. |
| OI-014 | Data maintenance | Define who maintains POI records and how inaccurate or closed places are handled. | The development team, through versioned data loads. No in-app administration. Closed places are flagged inactive, not deleted. |
| OI-015 | Trip history | Determine which trip data users can view, delete, or retain. | Users can view and delete their own trip history (statuses and visit times). |
| OI-016 | Automatic suggestions | Should nearby suggestions be pushed when the user moves far, or only when the user asks? | Only when the user asks (FR-074). An opt-in automatic mode can be added later. |

## 11. Future Enhancements

- Expansion beyond Goa.
- Offline maps and itinerary access.
- Itinerary sharing.
- Collaborative trip planning.
- Advanced place filtering.
- Personalized recommendations based on prior trips and ratings.
- An in-app administration interface, with content moderation and place-data correction workflows.
- Opt-in automatic nearby suggestions while travelling (OI-016).
- Reliable location updates with the screen locked, for example through a native wrapper.
- Additional trip statistics and travel history.

## 12. Requirement Traceability

Requirements are grouped by functional area and assigned unique identifiers. These identifiers should be retained during design and testing so each requirement can be traced to its implementation and test case.

| Functional area | Requirements | Architecture module |
| --- | --- | --- |
| Accounts | FR-001 to FR-007, FR-104, FR-105 | Identity and accounts |
| Places, categories, interests, maps | FR-008 to FR-025, FR-052 to FR-060, FR-099 | Places and discovery |
| Itinerary generation | FR-026 to FR-040, FR-100 to FR-103 | Itinerary engine |
| Itinerary management | FR-041 to FR-051 | Itinerary manager |
| Live trip and live location | FR-061 to FR-073, FR-096, FR-097 | Live trip |
| Nearby alternatives | FR-074 to FR-083, FR-098 | Alternatives |
| Reviews, ratings, photos | FR-084 to FR-095, FR-105, FR-106 | Reviews and media |

New identifiers in version 1.1: FR-096 to FR-103, NFR-030 to NFR-032, BR-019 to BR-020, AC-021 to AC-024, OI-016.
New identifiers in version 1.2: FR-104 to FR-106, AC-025.

## Appendix A. Category and Interest Catalogue

The catalogue has 11 broad groups and 42 specific types. Types marked proposed are suggestions for Goa and need confirmation (OI-002). Each specific type is also a selectable interest inside its group. A place can have several types, including types in different groups, such as a cafe inside a heritage house.

| Group | Specific types | Status |
| --- | --- | --- |
| Historical | Fort, Historical Site, Monument | Provided. Split from Historical & Heritage. |
| Heritage | Heritage House, Museum | Provided. Split from Historical & Heritage. Art Gallery is proposed. |
| Food | Restaurant, Cafe, Bakery, Food Market | Provided. Split from Food & Drink. Beach Shack is proposed. |
| Drink | Bar | Provided. Split from Food & Drink. Brewery and Feni Distillery are proposed. |
| Entertainment | Nightclub, Amusement Park, Casino, Cinema | Provided. Live Music Venue is proposed. |
| Nature | Garden | Group proposed. Garden provided. Beach, Waterfall, Wildlife Sanctuary, Spice Plantation, Viewpoint, and Island are proposed. |
| Religious | Church, Temple, Mosque, Shrine | Proposed. |
| Adventure | Trekking, Zipline, Paragliding | Proposed. |
| Water Sports | Parasailing, Jet Skiing, Scuba Diving, Boat Cruise | Proposed. |
| Shopping | Flea Market, Shopping Mall, Souvenir Shop | Proposed. |
| Wellness | Spa, Yoga Centre | Proposed. |

## Appendix B. Recommendation Weighting

These are starting values for the itinerary and alternatives rankings. They are configuration data (Section 5.7) and shall be tuned using real itineraries (OI-003). A selected interest carries about 4.5 times the weight of a selected group, so other places in a chosen group rank lower.

$$\text{score} = w_{s}\,S + w_{b}\,B + w_{r}\,\mathrm{bayes}(R, v) + w_{v}\,\frac{\ln(1+v)}{\ln(1+v_{\max})} + w_{t}\,T$$

| Symbol | Meaning | Starting value |
| --- | --- | --- |
| S | 1 if the place matches a selected interest, otherwise 0 | Weight 0.45 |
| B | 1 if the place is in a selected group, otherwise 0 | Weight 0.10 |
| bayes(R, v) | Rating R smoothed by review count v, so one 5-star review does not outrank 400 reviews at 4.6 | To be tuned |
| ln(1+v) term | Review volume, scaled by the largest count | To be tuned |
| T | Optional review-text signal, 0 if unavailable | To be tuned |
| Group with no interest chosen | Places count as interest matches at this share of the interest weight (FR-100) | 60 percent |
| Group-only places | Maximum share of all stops (FR-101) | 25 percent |

Example: a traveller picks the groups Historical and Heritage and the interests Fort and Museum.

| Place | Types | Selected interest | Selected group | Interest score |
| --- | --- | --- | --- | --- |
| A fort | Fort, Historical Site | Yes | Yes | 0.55 |
| A museum | Museum | Yes | Yes | 0.55 |
| A monument | Monument | No | Yes | 0.10 |
| A cafe in a heritage house | Cafe, Heritage House | No | Yes | 0.10 |
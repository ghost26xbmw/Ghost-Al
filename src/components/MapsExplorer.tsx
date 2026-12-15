import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useApiIsLoaded,
  useApiLoadingStatus,
  APILoadingStatus,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  BookmarkPlus,
  Compass,
  ExternalLink,
  MapPin,
  Navigation,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AuthRequiredError, authorizedFetch } from '../lib/apiClient';
import { triggerHaptic } from '../lib/clientUtils';

interface MapsExplorerProps {
  isSignedIn: boolean;
  onRequireAuth?: () => void;
}

interface PlaceSpot {
  id: string;
  placeId?: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  category?: string;
  notes?: string;
  uri?: string;
}

interface GroundedPlaceLink {
  title: string;
  uri: string;
  placeId?: string;
  reviewSnippets?: string[];
}

interface MapsLatLngLike {
  lat: () => number;
  lng: () => number;
}

interface MapsBoundsLike {
  north: number;
  south: number;
  east: number;
  west: number;
}

interface MapsPolylineLike {
  setOptions: (opts: { strokeColor: string; strokeWeight: number }) => void;
  setMap: (map: unknown) => void;
}

interface MapsAutocompleteSuggestionLike {
  placePrediction?: {
    placeId?: string;
    text: { text: string };
    toPlace: () => {
      fetchFields: (opts: { fields: string[] }) => Promise<void>;
      id?: string;
      displayName?: string;
      formattedAddress?: string;
      location?: MapsLatLngLike;
      viewport?: MapsBoundsLike;
      googleMapsURI?: string;
    };
  };
}

interface MapsSessionTokenLike {
  readonly __brand?: 'MapsSessionToken';
}

interface MapsPlacesLibraryLike {
  AutocompleteSessionToken: new () => MapsSessionTokenLike;
  AutocompleteSuggestion: {
    fetchAutocompleteSuggestions: (req: {
      input: string;
      sessionToken: MapsSessionTokenLike;
    }) => Promise<{ suggestions?: MapsAutocompleteSuggestionLike[] }>;
  };
}

const DEFAULT_CENTER = { lat: 51.5074, lng: -0.1278 }; // London

function emitGmpQuotaIfExhausted(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err || '');
  if (
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('QuotaExceeded') ||
    msg.includes('429')
  ) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
}

function InteractiveMarker({
  spot,
  isSelected,
  onSelect,
}: {
  spot: PlaceSpot;
  isSelected: boolean;
  onSelect: (spot: PlaceSpot) => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: spot.lat, lng: spot.lng }}
        title={spot.name}
        onClick={() => onSelect(spot)}
      >
        <Pin
          background={isSelected ? '#06B6D4' : '#8B5CF6'}
          borderColor={isSelected ? '#0E7490' : '#4C1D95'}
          glyphColor="#FFFFFF"
          scale={isSelected ? 1.25 : 1.0}
        />
      </AdvancedMarker>
      {isSelected && marker && (
        <InfoWindow anchor={marker} maxWidth={260} onCloseClick={() => onSelect(spot)}>
          <div className="p-1 text-xs text-slate-900">
            <div className="font-semibold">{spot.name}</div>
            {spot.address && <div className="mt-0.5 text-slate-600">{spot.address}</div>}
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function RouteLayer({
  origin,
  destination,
  travelMode,
  onRouteSummary,
}: {
  origin: { lat: number; lng: number } | null;
  destination: { lat: number; lng: number } | null;
  travelMode: 'DRIVING' | 'WALKING' | 'BICYCLING' | 'TRANSIT';
  onRouteSummary: (summary: { distanceKm: string; durationMins: number } | null, error?: string) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<MapsPolylineLike[]>([]);

  useEffect(() => {
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    if (!map || !routesLib || !origin || !destination) {
      onRouteSummary(null);
      return;
    }

    let cancelled = false;
    const request = {
      origin,
      destination,
      travelMode,
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
    };

    const routeClass = routesLib.Route as unknown as {
      computeRoutes: (req: Record<string, unknown>) => Promise<{
        routes?: Array<{
          createPolylines: () => MapsPolylineLike[];
          viewport?: MapsBoundsLike;
          distanceMeters?: number;
          durationMillis?: number;
        }>;
      }>;
    };

    routeClass
      .computeRoutes(request)
      .then((res) => {
        if (cancelled) return;
        const primaryRoute = res.routes?.[0];
        if (!primaryRoute) {
          onRouteSummary(null, 'No route found between selected points.');
          return;
        }
        const newPolylines = primaryRoute.createPolylines();
        newPolylines.forEach((poly) => {
          poly.setOptions({
            strokeColor: '#06B6D4',
            strokeWeight: 5,
          });
          poly.setMap(map);
        });
        polylinesRef.current = newPolylines;
        if (primaryRoute.viewport) {
          map.fitBounds(primaryRoute.viewport as Parameters<typeof map.fitBounds>[0]);
        }
        onRouteSummary({
          distanceKm: ((primaryRoute.distanceMeters ?? 0) / 1000).toFixed(1),
          durationMins: Math.max(1, Math.round((primaryRoute.durationMillis ?? 0) / 60000)),
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        emitGmpQuotaIfExhausted(err);
        onRouteSummary(
          null,
          err instanceof Error ? err.message : 'Unable to compute directions.'
        );
      });

    return () => {
      cancelled = true;
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, [map, routesLib, origin, destination, travelMode, onRouteSummary]);

  return null;
}

function PlacesAutocompleteBar({
  onSelectPlace,
}: {
  onSelectPlace: (spot: PlaceSpot) => void;
}) {
  const placesLib = useMapsLibrary('places') as unknown as MapsPlacesLibraryLike | null;
  const map = useMap();
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<MapsAutocompleteSuggestionLike[]>([]);
  const [loading, setLoading] = useState(false);
  const tokenRef = useRef<MapsSessionTokenLike | null>(null);

  useEffect(() => {
    if (!placesLib || !query.trim()) {
      setSuggestions([]);
      return;
    }

    const timer = window.setTimeout(() => {
      if (!tokenRef.current) {
        tokenRef.current = new placesLib.AutocompleteSessionToken();
      }
      setLoading(true);
      placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input: query.trim(),
        sessionToken: tokenRef.current,
      })
        .then((res: { suggestions?: MapsAutocompleteSuggestionLike[] }) => {
          setSuggestions(res.suggestions ?? []);
        })
        .catch((err: unknown) => {
          emitGmpQuotaIfExhausted(err);
          setSuggestions([]);
        })
        .finally(() => setLoading(false));
    }, 220);

    return () => window.clearTimeout(timer);
  }, [placesLib, query]);

  const handleChooseSuggestion = async (suggestion: MapsAutocompleteSuggestionLike) => {
    if (!suggestion.placePrediction) return;
    try {
      const place = suggestion.placePrediction.toPlace();
      await place.fetchFields({
        fields: ['id', 'displayName', 'formattedAddress', 'location', 'viewport', 'googleMapsURI'],
      });
      const loc = place.location;
      if (loc) {
        const lat = loc.lat();
        const lng = loc.lng();
        const spot: PlaceSpot = {
          id: `place_${place.id || Date.now()}`,
          placeId: place.id || undefined,
          name: place.displayName || suggestion.placePrediction.text.text,
          address: place.formattedAddress || '',
          lat,
          lng,
          category: 'Searched Place',
          uri: place.googleMapsURI || undefined,
        };
        if (map && place.viewport) {
          map.fitBounds(place.viewport as Parameters<typeof map.fitBounds>[0]);
        } else if (map) {
          map.panTo({ lat, lng });
          map.setZoom(14);
        }
        onSelectPlace(spot);
      }
      tokenRef.current = null;
      setSuggestions([]);
      setQuery('');
    } catch (err) {
      emitGmpQuotaIfExhausted(err);
    }
  };

  return (
    <div className="relative">
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#9A9AB0]" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search any address, landmark, or place..."
          aria-label="Search Google Places"
          className="min-h-[44px] w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] pl-10 pr-3 text-sm text-[#EDEDF5] placeholder-[#9A9AB0] focus:border-cyan-400 focus:outline-none"
        />
        {loading && (
          <span className="absolute right-3 text-[11px] text-cyan-300">Searching...</span>
        )}
      </div>
      {suggestions.length > 0 && (
        <ul
          role="listbox"
          className="absolute z-30 mt-1.5 max-h-60 w-full overflow-y-auto rounded-2xl border border-[#24242F] bg-[#14141C] p-1.5 shadow-2xl"
        >
          {suggestions.map((s, idx) => (
            <li key={s.placePrediction?.placeId || idx}>
              <button
                type="button"
                onClick={() => void handleChooseSuggestion(s)}
                className="flex min-h-[40px] w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs text-[#EDEDF5] hover:bg-[#1E1E2A]"
              >
                <MapPin className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                <span className="truncate">{s.placePrediction?.text.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MapsViewportContent({
  isSignedIn,
  onRequireAuth,
}: MapsExplorerProps) {
  const isLoaded = useApiIsLoaded();
  const status = useApiLoadingStatus();
  const map = useMap();

  const [center, setCenter] = useState(DEFAULT_CENTER);
  const [spots, setSpots] = useState<PlaceSpot[]>([]);
  const [selectedSpot, setSelectedSpot] = useState<PlaceSpot | null>(null);
  const [savedPlaces, setSavedPlaces] = useState<PlaceSpot[]>([]);

  const [routeOrigin, setRouteOrigin] = useState<{ lat: number; lng: number } | null>(null);
  const [routeDest, setRouteDest] = useState<{ lat: number; lng: number } | null>(null);
  const [travelMode, setTravelMode] = useState<'DRIVING' | 'WALKING' | 'BICYCLING' | 'TRANSIT'>('DRIVING');
  const [routeSummary, setRouteSummary] = useState<{
    distanceKm: string;
    durationMins: number;
  } | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);

  const [aiQuery, setAiQuery] = useState('');
  const [aiAnswer, setAiAnswer] = useState('');
  const [groundedPlaces, setGroundedPlaces] = useState<GroundedPlaceLink[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const loadSavedPlaces = useCallback(async () => {
    if (!isSignedIn) return;
    try {
      const res = await authorizedFetch('/api/sql/places');
      if (!res.ok) return;
      const data = (await res.json()) as {
        places?: Array<{
          id: string;
          placeId?: string;
          name: string;
          address?: string;
          lat: number;
          lng: number;
          category?: string;
          notes?: string;
        }>;
      };
      if (Array.isArray(data.places)) {
        setSavedPlaces(
          data.places.map((p) => ({
            id: p.id,
            placeId: p.placeId,
            name: p.name,
            address: p.address || '',
            lat: Number(p.lat),
            lng: Number(p.lng),
            category: p.category || 'Saved',
            notes: p.notes || '',
          }))
        );
      }
    } catch {
      // Quiet fallback when offline or unauthenticated
    }
  }, [isSignedIn]);

  useEffect(() => {
    void loadSavedPlaces();
  }, [loadSavedPlaces]);

  const handleLocateMe = () => {
    if (!navigator.geolocation) {
      setErrorMsg('Geolocation is unavailable in this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setCenter(coords);
        map?.panTo(coords);
        map?.setZoom(13);
        const meSpot: PlaceSpot = {
          id: 'my-location',
          name: 'Current Location',
          address: `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`,
          lat: coords.lat,
          lng: coords.lng,
          category: 'Origin',
        };
        setRouteOrigin(coords);
        setSelectedSpot(meSpot);
      },
      () => {
        setErrorMsg('Unable to read GPS location. Using current map center instead.');
      },
      { enableHighAccuracy: false, timeout: 6000 }
    );
  };

  const handleSaveSpot = async (spot: PlaceSpot) => {
    if (!isSignedIn) {
      onRequireAuth?.();
      setSaveFeedback('Sign in with Google to save places across devices.');
      return;
    }
    try {
      const res = await authorizedFetch('/api/sql/places', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          placeId: spot.placeId || '',
          name: spot.name,
          address: spot.address,
          lat: spot.lat,
          lng: spot.lng,
          category: spot.category || 'Saved',
          notes: spot.notes || '',
        }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(d?.error || 'Could not save place.');
      }
      triggerHaptic(8);
      setSaveFeedback(`Saved "${spot.name}".`);
      void loadSavedPlaces();
    } catch (err) {
      if (err instanceof AuthRequiredError) onRequireAuth?.();
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save place.');
    }
  };

  const handleDeleteSavedSpot = async (id: string) => {
    try {
      const res = await authorizedFetch(`/api/sql/places/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setSavedPlaces((prev) => prev.filter((p) => p.id !== id));
      }
    } catch {
      // ignore
    }
  };

  const handleAskMapsAi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiQuery.trim() || aiLoading) return;
    setAiLoading(true);
    setErrorMsg(null);
    triggerHaptic(10);

    try {
      const res = await authorizedFetch('/api/maps/grounding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: aiQuery.trim(),
          latitude: center.lat,
          longitude: center.lng,
        }),
      });
      if (res.status === 429) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      const data = await res.json();
      if (!res.ok) {
        if (data?.error?.status === 'RESOURCE_EXHAUSTED') {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        throw new Error(data.error || 'Maps search failed.');
      }
      setAiAnswer(data.text || '');
      setGroundedPlaces(Array.isArray(data.places) ? data.places : []);
    } catch (err) {
      if (err instanceof AuthRequiredError) onRequireAuth?.();
      emitGmpQuotaIfExhausted(err);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to query Google Maps.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleRouteCallback = useCallback(
    (summary: { distanceKm: string; durationMins: number } | null, error?: string) => {
      setRouteSummary(summary);
      setRouteError(error || null);
    },
    []
  );

  const visibleMarkers = [...spots, ...savedPlaces].reduce<PlaceSpot[]>((acc, item) => {
    if (!acc.some((existing) => existing.id === item.id)) acc.push(item);
    return acc;
  }, []);

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 md:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#EDEDF5]">Maps & Places</h1>
          <p className="mt-1 text-sm text-[#9A9AB0]">
            Real-time Google Maps explorer, Places autocomplete, route directions, and AI location answers.
          </p>
        </div>
        <button
          type="button"
          onClick={handleLocateMe}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#24242F] bg-[#14141C] px-3.5 text-xs font-medium text-[#EDEDF5] hover:border-cyan-500/40"
        >
          <Compass className="h-4 w-4 text-cyan-400" />
          <span>Use My Location</span>
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-500/40 bg-amber-950/30 px-4 py-3 text-xs text-amber-200"
        >
          {errorMsg}
        </div>
      )}

      {saveFeedback && (
        <div
          role="status"
          className="rounded-2xl border border-cyan-500/40 bg-cyan-950/30 px-4 py-2.5 text-xs text-cyan-200"
        >
          {saveFeedback}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Map Column */}
        <div className="space-y-3 lg:col-span-8">
          <PlacesAutocompleteBar
            onSelectPlace={(spot) => {
              setSpots((prev) => [spot, ...prev.filter((s) => s.id !== spot.id)]);
              setSelectedSpot(spot);
              setCenter({ lat: spot.lat, lng: spot.lng });
            }}
          />

          <div
            data-testid="maps-container"
            className="relative h-[440px] w-full overflow-hidden rounded-xl border border-[#24242F] bg-[#14141C] lg:h-[540px]"
          >
            {status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE ? (
              <div className="flex h-full flex-col items-center justify-center p-6 text-center text-sm text-[#9A9AB0]">
                <MapPin className="h-8 w-8 text-amber-400" />
                <p className="mt-2 font-medium text-[#EDEDF5]">Google Maps failed to load</p>
                <p className="mt-1 text-xs">
                  Check network access or your configured Google Maps Platform API key.
                </p>
              </div>
            ) : (
              <GoogleMap
                mapId="DEMO_MAP_ID"
                defaultCenter={DEFAULT_CENTER}
                defaultZoom={12}
                gestureHandling="greedy"
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                onCameraChanged={(ev) => {
                  setCenter(ev.detail.center);
                }}
                style={{ width: '100%', height: '100%' }}
              >
                {visibleMarkers.map((spot) => (
                  <InteractiveMarker
                    key={spot.id}
                    spot={spot}
                    isSelected={selectedSpot?.id === spot.id}
                    onSelect={(s) => setSelectedSpot(s)}
                  />
                ))}

                <RouteLayer
                  origin={routeOrigin}
                  destination={routeDest}
                  travelMode={travelMode}
                  onRouteSummary={handleRouteCallback}
                />
              </GoogleMap>
            )}
            {!isLoaded && status !== APILoadingStatus.FAILED && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#0A0A0F]/60 text-xs text-[#9A9AB0]">
                Loading Google Maps...
              </div>
            )}
          </div>

          {/* Selected Place & Route Action Bar */}
          {selectedSpot && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#24242F] bg-[#14141C] p-4">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-[#EDEDF5]">
                  {selectedSpot.name}
                </div>
                <div className="truncate text-xs text-[#9A9AB0]">
                  {selectedSpot.address ||
                    `${selectedSpot.lat.toFixed(4)}, ${selectedSpot.lng.toFixed(4)}`}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRouteOrigin({ lat: selectedSpot.lat, lng: selectedSpot.lng })}
                  className="min-h-[38px] rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs font-medium text-[#EDEDF5] hover:border-cyan-400/40"
                >
                  Set Origin
                </button>
                <button
                  type="button"
                  onClick={() => setRouteDest({ lat: selectedSpot.lat, lng: selectedSpot.lng })}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs font-medium text-cyan-300 hover:border-cyan-400/50"
                >
                  <Navigation className="h-3.5 w-3.5" />
                  <span>Route Here</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveSpot(selectedSpot)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl ghost-gradient px-3.5 text-xs font-semibold text-white"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  <span>Save</span>
                </button>
              </div>
            </div>
          )}

          {(routeOrigin || routeDest) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#24242F] bg-[#14141C] p-3.5 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-medium text-[#EDEDF5]">Directions:</span>
                <select
                  aria-label="Travel mode"
                  value={travelMode}
                  onChange={(e) =>
                    setTravelMode(
                      e.target.value as 'DRIVING' | 'WALKING' | 'BICYCLING' | 'TRANSIT'
                    )
                  }
                  className="min-h-[34px] rounded-lg border border-[#24242F] bg-[#0A0A0F] px-2 text-xs text-[#EDEDF5]"
                >
                  <option value="DRIVING">Driving</option>
                  <option value="WALKING">Walking</option>
                  <option value="BICYCLING">Cycling</option>
                  <option value="TRANSIT">Transit</option>
                </select>
                {routeSummary && (
                  <span className="font-mono text-cyan-300 tabular-nums">
                    {routeSummary.distanceKm} km · {routeSummary.durationMins} min
                  </span>
                )}
                {routeError && <span className="text-amber-300">{routeError}</span>}
              </div>
              <button
                type="button"
                onClick={() => {
                  setRouteOrigin(null);
                  setRouteDest(null);
                  setRouteSummary(null);
                }}
                className="text-xs text-[#9A9AB0] hover:text-white"
              >
                Clear Route
              </button>
            </div>
          )}
        </div>

        {/* AI Maps Grounding + Saved Places Column */}
        <div className="space-y-4 lg:col-span-4">
          <form
            onSubmit={handleAskMapsAi}
            className="space-y-3 rounded-3xl border border-[#24242F] bg-[#14141C] p-4"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-[#EDEDF5]">
              <Sparkles className="h-4 w-4 text-cyan-400" />
              <span>Ask Ghost Maps AI</span>
            </div>
            <p className="text-xs text-[#9A9AB0]">
              Ask for coffee shops, charging stations, hidden parks, or transit hubs near the map viewport.
            </p>
            <textarea
              rows={2}
              value={aiQuery}
              onChange={(e) => setAiQuery(e.target.value)}
              placeholder="Best specialty coffee open now near the current map center..."
              className="w-full rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3 text-xs text-[#EDEDF5] placeholder-[#9A9AB0] focus:border-violet-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={aiLoading || !aiQuery.trim()}
              className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl ghost-gradient text-xs font-semibold text-white disabled:opacity-50"
            >
              <span>{aiLoading ? 'Searching Google Maps...' : 'Ask with Google Maps'}</span>
            </button>

            {aiAnswer && (
              <div className="space-y-2.5 border-t border-[#24242F] pt-3">
                <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#EDEDF5]">
                  {aiAnswer}
                </p>
                {groundedPlaces.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-[#9A9AB0]">
                      Grounded Google Maps Sources
                    </div>
                    {groundedPlaces.map((pl, idx) => (
                      <div
                        key={`${pl.uri}-${idx}`}
                        className="rounded-xl border border-[#24242F] bg-[#0A0A0F] p-2.5 text-xs"
                      >
                        <a
                          href={pl.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-cyan-300 hover:underline"
                        >
                          <span>{pl.title}</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                        {pl.reviewSnippets && pl.reviewSnippets.length > 0 && (
                          <p className="mt-1 text-[11px] text-[#9A9AB0]">
                            "{pl.reviewSnippets[0]}"
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </form>

          <div className="space-y-2.5 rounded-3xl border border-[#24242F] bg-[#14141C] p-4">
            <h2 className="text-sm font-semibold text-[#EDEDF5]">
              Saved Places ({savedPlaces.length})
            </h2>
            {savedPlaces.length === 0 ? (
              <p className="text-xs text-[#9A9AB0]">
                {isSignedIn
                  ? 'Search a location and click Save to bookmark it to your account.'
                  : 'Sign in with Google to save places across sessions.'}
              </p>
            ) : (
              <div className="max-h-60 space-y-2 overflow-y-auto">
                {savedPlaces.map((place) => (
                  <div
                    key={place.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[#24242F] bg-[#0A0A0F] p-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSpot(place);
                        map?.panTo({ lat: place.lat, lng: place.lng });
                        map?.setZoom(14);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate text-xs font-medium text-[#EDEDF5]">
                        {place.name}
                      </div>
                      <div className="truncate text-[11px] text-[#9A9AB0]">
                        {place.address || place.category}
                      </div>
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove saved place ${place.name}`}
                      onClick={() => void handleDeleteSavedSpot(place.id)}
                      className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg text-[#9A9AB0] hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export const MapsExplorer: React.FC<MapsExplorerProps> = ({ isSignedIn, onRequireAuth }) => {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';

  if (!apiKey) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 text-center">
        <div className="rounded-3xl border border-[#24242F] bg-[#14141C] p-8">
          <MapPin className="mx-auto h-9 w-9 text-cyan-400" />
          <h1 className="mt-3 font-display text-xl font-bold text-[#EDEDF5]">
            Google Maps Key Required
          </h1>
          <p className="mt-2 text-xs text-[#9A9AB0]">
            Add <code>VITE_GOOGLE_MAPS_API_KEY</code> to your environment secrets to load the interactive Google Maps explorer.
          </p>
        </div>
      </div>
    );
  }

  return (
    <APIProvider apiKey={apiKey} libraries={['places', 'routes', 'marker']}>
      <MapsViewportContent isSignedIn={isSignedIn} onRequireAuth={onRequireAuth} />
    </APIProvider>
  );
};


const cities = {
    Pune: [18.5204, 73.8567],
    Mumbai: [19.0760, 72.8777],
    Delhi: [28.6139, 77.2090],
    Bengaluru: [12.9716, 77.5946],
    Hyderabad: [17.3850, 78.4867],
    Chennai: [13.0827, 80.2707],
    Kolkata: [22.5726, 88.3639]
};
let pollutionChart = null;
// Initialize map centred on India
const map = L.map('map').setView([22.5, 79.0], 5);

// Add OpenStreetMap tiles
L.tileLayer(
    'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19
    }
).addTo(map);

// Separate layers for selected location and construction sites
let currentMarker = null;
// Store the currently selected EcoTrix location
let selectedEcoTrixLocation = null;

const constructionLayer = L.layerGroup().addTo(map);
const stationLayer = L.layerGroup().addTo(map);
const hotspotLayer = L.layerGroup().addTo(map);
let latestOpenAQStations = [];
let pendingProjectLocation = false;
const overlays = {
    "Construction Sites (OSM)": constructionLayer,
    "Air Quality Stations (OpenAQ)": stationLayer,
     "Potential Pollution Hotspots": hotspotLayer
};

L.control.layers(null, overlays, {
    collapsed: false
}).addTo(map);

const legend = L.control({ position: "bottomright" });

legend.onAdd = function () {
    const div = L.DomUtil.create("div", "map-legend");

    div.style.background = "white";
    div.style.padding = "10px";
    div.style.borderRadius = "8px";
    div.style.boxShadow = "0 1px 5px rgba(0,0,0,0.3)";

    div.innerHTML = `
        <b>Map Legend</b>
        <p><span style="color:#2e8b57;">●</span> Lower Concern construction record</p>
        <p><span style="color:#f39c12;">●</span> Moderate Concern construction record</p>
        <p><span style="color:#e74c3c;">●</span> Higher Concern construction record</p>
        <p><span style="color:#808080;">●</span> Insufficient Data</p>
        <p><span style="color:#42a5f5;">●</span> OpenAQ monitoring station</p>
        <p>📍 Selected Location</p>
    `;

    return div;
};

legend.addTo(map);
// Construction data status
const statusBox = document.createElement("div");

statusBox.style.cssText = `
    position: absolute;
    bottom: 12px;
    left: 12px;
    z-index: 1000;
    background: white;
    padding: 10px 14px;
    border-radius: 8px;
    font-size: 13px;
    box-shadow: 0 2px 8px rgba(0,0,0,0.2);
`;

statusBox.textContent = "Construction data: Select a city to load";
map.getContainer().appendChild(statusBox);

// Display selected city
function showCity() {

    const city = document.getElementById("citySelect").value;

    if (!city) {
        alert("Please select a city!");
        return;
    }

    const coordinates = cities[city];

    map.setView(coordinates, 11);

    if (currentMarker) {
        map.removeLayer(currentMarker);
    }

    currentMarker = L.marker(coordinates)
        .addTo(map)
        .bindPopup(city)
        .openPopup();

    updateLocation(city, coordinates);
    loadAirQuality(coordinates[0], coordinates[1], city);
loadOpenAQStations(coordinates[0], coordinates[1]);
    loadAirQuality(coordinates[0], coordinates[1], city);
}

// Allow users to click anywhere on the map

map.on('click', async function(event) {

    const lat = event.latlng.lat;
    const lng = event.latlng.lng;

    const coordinates = [lat, lng];

    if (currentMarker) {
        map.removeLayer(currentMarker);
    }

    currentMarker = L.marker(coordinates)
        .addTo(map)
        .bindPopup("Identifying location...")
        .openPopup();

    updateLocation("Identifying location...", coordinates);

    // Load environmental data using clicked coordinates
    loadAirQuality(lat, lng, "Selected Location");
    loadOpenAQStations(lat, lng);

    try {
        const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`;

        const response = await fetch(url);

        if (!response.ok) {
            throw new Error("Location lookup failed");
        }

        const data = await response.json();

        const address = data.address || {};

        const placeName =
            address.suburb ||
            address.neighbourhood ||
            address.village ||
            address.town ||
            address.city ||
            address.county ||
            data.display_name ||
            "Unknown Location";

        const city =
            address.city ||
            address.town ||
            address.village ||
            address.county ||
            "";

        const state = address.state || "";

        const fullName = [placeName, city, state]
            .filter((value, index, array) =>
                value && array.indexOf(value) === index
            )
            .join(", ");

        currentMarker
            .setPopupContent(`<b>${escapeHTML(fullName)}</b>`)
            .openPopup();

        updateLocation(fullName, coordinates);

    } catch (error) {
        console.error("Reverse geocoding error:", error);

        currentMarker
            .setPopupContent("Location name unavailable")
            .openPopup();

        updateLocation("Selected Location", coordinates);
    }
});


// Update location information
function updateLocation(name, coordinates) {

    selectedEcoTrixLocation = {
        name: name,
        latitude: Number(coordinates[0]),
        longitude: Number(coordinates[1])
    };

    syncLocationToBotpress(selectedEcoTrixLocation);
    window.dispatchEvent(new CustomEvent("ecotrix-location-selected", {
        detail: selectedEcoTrixLocation
    }));


    document.getElementById("locationName").innerText = name;

    document.getElementById("coordinates").innerText =
        "Latitude: " + coordinates[0].toFixed(4) +
        " | Longitude: " + coordinates[1].toFixed(4);

    if (pendingProjectLocation && name !== "Identifying location...") {
        document.getElementById("projectLocation").value = name;
        document.getElementById("projectLatitude").value = coordinates[0];
        document.getElementById("projectLongitude").value = coordinates[1];
        pendingProjectLocation = false;
        showWorkspaceView("projects");
        document.getElementById("projectFormMessage").textContent =
            "Map location selected. Save the project to keep these coordinates.";
    }
}

async function searchPlace() {

    const input = document.getElementById("placeSearch");
    const status = document.getElementById("searchStatus");

    const place = input.value.trim();

    if (!place) {
        status.textContent = "Please enter a place name.";
        return;
    }

    status.textContent = "Searching for " + place + "...";

    try {

        // Restrict search results to India
        const url =
            "https://nominatim.openstreetmap.org/search?" +
            new URLSearchParams({
                q: place + ", India",
                format: "jsonv2",
                limit: "5",
                countrycodes: "in"
            });

        const response = await fetch(url);

        if (!response.ok) {
            throw new Error("Location search failed: " + response.status);
        }

        const results = await response.json();

        if (results.length === 0) {
            status.textContent = "Location not found. Try another search.";
            return;
        }


        // Use the first matching result
        const result = results[0];

        const lat = parseFloat(result.lat);
        const lng = parseFloat(result.lon);

        const coordinates = [lat, lng];

        // Move map to the searched location
        map.setView(coordinates, 14);

        // Remove previous selected-location marker
        if (currentMarker) {
            map.removeLayer(currentMarker);
        }

        // Add new selected-location marker
        currentMarker = L.marker(coordinates)
            .addTo(map)
            .bindPopup(
                `<b>${escapeHTML(result.display_name)}</b>`
            )
            .openPopup();

        // Update location information
        updateLocation(result.display_name, coordinates);
        loadAirQuality(lat, lng, result.display_name);
        loadOpenAQStations(lat, lng);
        

        status.textContent = "Location found!";

    } catch (error) {

        console.error("Location search error:", error);

        status.textContent =
            "Unable to search location. Please try again.";
    }
}


function getAQICategory(aqi) {
    if (aqi == null) {
        return { text: "Data unavailable", className: "" };
    }

    if (aqi <= 50) {
        return { text: "Good", className: "aqi-good" };
    } else if (aqi <= 100) {
        return { text: "Moderate", className: "aqi-moderate" };
    } else if (aqi <= 150) {
        return {
            text: "Unhealthy for Sensitive Groups",
            className: "aqi-sensitive"
        };
    } else if (aqi <= 200) {
        return { text: "Unhealthy", className: "aqi-unhealthy" };
    } else if (aqi <= 300) {
        return { text: "Very Unhealthy", className: "aqi-very-unhealthy" };
    }
    return { text: "Hazardous", className: "aqi-hazardous" };
}

async function loadAirQuality(lat, lon, placeName) {

    const status = document.getElementById("aqiStatus");

    status.textContent = "Fetching air quality information...";

    document.getElementById("aqiLocation").textContent =
        "Location: " + placeName;

    try {

        const url =
            "https://air-quality-api.open-meteo.com/v1/air-quality?" +
            new URLSearchParams({
                latitude: lat,
                longitude: lon,
                current: "us_aqi,pm2_5,pm10,nitrogen_dioxide,ozone",
                timezone: "auto"
            });

        const response = await fetch(url);

        if (!response.ok) {
            throw new Error("API error: " + response.status);
        }

        const data = await response.json();

        if (!data.current) {
            throw new Error("Air quality data unavailable");
        }

        const air = data.current;

        function displayValue(id, value) {
            document.getElementById(id).textContent =
                value == null ? "N/A" : Number(value).toFixed(1);
        }

        // Update existing pollution cards
        displayValue("aqiValue", air.us_aqi);
        const aqiCategory = document.getElementById("aqiCategory");

const category = getAQICategory(air.us_aqi);

aqiCategory.textContent = category.text;
aqiCategory.className = category.className;

// Pollution Risk Assessment
const aqi = air.us_aqi;

let riskLevel = "";
let riskReason = "";
let riskRecommendation = "";

if (aqi == null) {
    riskLevel = "Data unavailable";
    riskReason = "AQI information could not be retrieved.";
    riskRecommendation = "Please try selecting the location again.";

} else if (aqi <= 50) {
    riskLevel = "Low Risk";
    riskReason = "Air quality is considered good.";
    riskRecommendation = "Enjoy normal outdoor activities.";

} else if (aqi <= 100) {
    riskLevel = "Moderate Risk";
    riskReason = "Air quality is acceptable, but unusually sensitive people may experience minor effects.";
    riskRecommendation = "Sensitive individuals should consider reducing prolonged outdoor exertion.";

} else if (aqi <= 150) {
    riskLevel = "High Risk";
    riskReason = "Air pollution may affect sensitive groups.";
    riskRecommendation = "Children, older adults and people with respiratory conditions should reduce prolonged outdoor exertion.";

} else if (aqi <= 200) {
    riskLevel = "High Risk";
    riskReason = "Air quality is unhealthy for everyone.";
    riskRecommendation = "Reduce prolonged outdoor activities.";

} else if (aqi <= 300) {
    riskLevel = "Very High Risk";
    riskReason = "Air pollution can cause significant health effects.";
    riskRecommendation = "Avoid prolonged outdoor activities.";

} else {
    riskLevel = "Severe Risk";
    riskReason = "Air quality is hazardous.";
    riskRecommendation = "Avoid outdoor exposure as much as possible.";
}

document.getElementById("riskLevel").textContent = riskLevel;
document.getElementById("riskReason").textContent = "Reason: " + riskReason;
document.getElementById("riskRecommendation").textContent =
    "Recommendation: " + riskRecommendation;


        displayValue("pm25Value", air.pm2_5);
        displayValue("pm10Value", air.pm10);
        displayValue("no2Value", air.nitrogen_dioxide);
        displayValue("ozoneValue", air.ozone);

        // Update pollutant comparison chart
        const chartCanvas = document.getElementById("pollutionChart");

        if (chartCanvas) {

            if (pollutionChart) {
                pollutionChart.destroy();
            }

            pollutionChart = new Chart(chartCanvas, {
                type: "bar",

                data: {
                    labels: ["PM2.5", "PM10", "NO₂", "Ozone"],

                    datasets: [{
                        label: "Concentration (µg/m³)",

                        data: [
                            air.pm2_5,
                            air.pm10,
                            air.nitrogen_dioxide,
                            air.ozone
                        ],

                        backgroundColor: [
                            "#2E86AB",
                            "#F18F01",
                            "#C73E1D",
                            "#6A994E"
                        ],

                        borderRadius: 6
                    }]
                },

                options: {
                    responsive: true,

                    plugins: {
                        legend: {
                            display: true
                        }
                    },

                    scales: {
                        y: {
                            beginAtZero: true,
                            title: {
                                display: true,
                                text: "Concentration (µg/m³)"
                            }
                        }
                    }
                }
            });
        }

        status.textContent =
            "Model estimate | Data time: " + air.time;

        console.log("Air quality data:", data);

    } catch (error) {

        console.error("Air quality error:", error);

        status.textContent =
            "Air quality data is currently unavailable.";
    }
}

// Safely display text inside popup HTML
function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[char]);
}
// Calculate distance between two geographical coordinates
function calculateDistance(lat1, lon1, lat2, lon2) {

    const earthRadius = 6371000; // Earth's radius in metres

    const toRadians = degrees => degrees * Math.PI / 180;

    const dLat = toRadians(lat2 - lat1);
    const dLon = toRadians(lon2 - lon1);

    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRadians(lat1)) *
        Math.cos(toRadians(lat2)) *
        Math.sin(dLon / 2) ** 2;

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return earthRadius * c;
}

// Fetch construction records from OpenStreetMap using Overpass API
async function loadConstructionSites() {

    // Avoid requesting huge areas at low zoom levels
    if (map.getZoom() < 10) {
        constructionLayer.clearLayers();
        hotspotLayer.clearLayers();
        statusBox.textContent =
            "Zoom in to view construction records";
        document.getElementById("lowerRiskCount").textContent = "0";
        document.getElementById("moderateRiskCount").textContent = "0";
        document.getElementById("higherRiskCount").textContent = "0";
        document.getElementById("insufficientDataCount").textContent = "0";
        return;
    }

    const bounds = map.getBounds();

    const south = bounds.getSouth();
    const west = bounds.getWest();
    const north = bounds.getNorth();
    const east = bounds.getEast();

    const query = `
        [out:json][timeout:25];

        (
            nwr["landuse"="construction"]
                (${south},${west},${north},${east});

            nwr["building"="construction"]
                (${south},${west},${north},${east});

            nwr["highway"="construction"]
                (${south},${west},${north},${east});

            nwr["railway"="construction"]
                (${south},${west},${north},${east});
        );

        out center tags;

        
    `;

    statusBox.textContent = "Loading construction records...";

    try {

       
const servers = [
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://ovp.dresel.systems/api-as/interpreter",
    "https://overpass-api.de/api/interpreter"
];

let data = null;
let lastError = null;

for (const server of servers) {
    try {
        console.log("Trying Overpass server:", server);

        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), 20000);
        const response = await fetch(server, {
            method: "POST",
            body: new URLSearchParams({ data: query }),
            signal: controller.signal
        });
        window.clearTimeout(timeoutId);

        if (!response.ok) {
            throw new Error("HTTP " + response.status);
        }

        data = await response.json();

        console.log("Connected successfully:", server);
        break;

    } catch (error) {
        console.warn("Server failed:", server, error);
        lastError = error;
    }
}

if (!data) {
    throw new Error(
        "All Overpass servers failed. " + lastError
    );
}


        // Remove old construction markers
        constructionLayer.clearLayers();

        let count = 0;
        let lowerRiskCount = 0;
    let moderateRiskCount = 0;
    let higherRiskCount = 0;
    let insufficientDataCount = 0;

        data.elements.forEach(element => {

            // Get coordinates for nodes and ways/relations
            const lat = element.lat ?? element.center?.lat;
            const lon = element.lon ?? element.center?.lon;

            if (lat === undefined || lon === undefined) {
                return;
            }

            const tags = element.tags || {};

          

           
const constructionType =
    tags.building === "construction" ? "Building Construction" :
    tags.landuse === "construction" ? "Land Development / Construction" :
    tags.highway === "construction" ? "Road Construction" :
    tags.railway === "construction" ? "Railway Construction" :
    "Construction Activity";

const siteName = tags.name || constructionType;

// Find the nearest available OpenAQ monitoring station
let nearestStation = null;
let nearestDistance = Infinity;

latestOpenAQStations.forEach(station => {

    if (station.latitude == null || station.longitude == null) {
        return;
    }

    const distance = calculateDistance(
        lat,
        lon,
        station.latitude,
        station.longitude
    );

    if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestStation = station;
    }
});

const nearestStationInfo = nearestStation
    ? `${escapeHTML(nearestStation.name || "Unnamed station")} (${(nearestDistance / 1000).toFixed(2)} km away)`
    : "No nearby monitoring station data available";

        // Assess potential pollution concern using nearest station's PM2.5
let hotspotRisk = "Insufficient Data";
let hotspotColor = "#808080";

if (nearestStation) {

    const pm25Measurement = (nearestStation.measurements || [])
    .find(item =>
        item.parameter?.toLowerCase().replace(/[^a-z0-9]/g, "") === "pm25"
    );

    if (pm25Measurement && pm25Measurement.value != null) {

        const pm25 = Number(pm25Measurement.value);

        if (pm25 < 15) {
            hotspotRisk = "Lower Concern";
            hotspotColor = "#2e8b57";

        } else if (pm25 <= 35) {
            hotspotRisk = "Moderate Concern";
            hotspotColor = "#f39c12";

        } else {
            hotspotRisk = "Higher Concern";
            hotspotColor = "#e74c3c";
        }
    }
}

// Count construction sites by pollution risk
if (hotspotRisk === "Lower Concern") {
    lowerRiskCount++;
} else if (hotspotRisk === "Moderate Concern") {
    moderateRiskCount++;
} else if (hotspotRisk === "Higher Concern") {
    higherRiskCount++;
} else {
    insufficientDataCount++;
}

            const popupContent = `
                <div>
                    <strong>${escapeHTML(siteName)}</strong>
                    <hr>
                    <b>Type:</b> ${escapeHTML(constructionType)}<br>
                    <b>OSM ID:</b> ${element.type}/${element.id}<br>
                    <b>Latitude:</b> ${lat.toFixed(5)}<br>
                    <b>Longitude:</b> ${lon.toFixed(5)}<br>
                    <b>Source:</b> OpenStreetMap
                    <b>Nearest AQI Station:</b> ${nearestStationInfo}<br>

                    <b>Potential Pollution Risk:</b>
<span style="color: ${hotspotColor}; font-weight: bold;">
    ${hotspotRisk}
</span><br>
                    <hr>
                    <small>Mapped record. Not independently verified.</small>
                </div>
            `;

            // Add construction marker
            L.circleMarker([lat, lon], {
                radius: 7,
                color: hotspotColor,
                fillColor: hotspotColor,
                fillOpacity: 0.8,
                weight: 2
            })
            .bindPopup(popupContent)
            .addTo(constructionLayer);

            count++;
        });
        statusBox.textContent =
            `Construction records found: ${count}`;

        document.getElementById("lowerRiskCount").textContent = lowerRiskCount;
        document.getElementById("moderateRiskCount").textContent = moderateRiskCount;
        document.getElementById("higherRiskCount").textContent = higherRiskCount;
        document.getElementById("insufficientDataCount").textContent = insufficientDataCount;

        console.log("Construction records:", data.elements);

    } catch (error) {

        console.error("Construction data error:", error);

        statusBox.textContent =
            "Unable to load construction data. Try again later.";
    }
}

// Reload construction data when the user moves or zooms the map
let loadTimer = null;

map.on('moveend', function() {

    clearTimeout(loadTimer);

    loadTimer = setTimeout(() => {
        loadConstructionSites();
    }, 700);
});


async function loadOpenAQStations(lat, lon) {
    

    const stationLayerStatus = document.getElementById("stationStatus");

    stationLayerStatus.textContent =
        "Searching for nearby monitoring stations...";

    try {

        const url =
            `http://127.0.0.1:8000/api/openaq/stations?lat=${lat}&lon=${lon}&radius=10000`;

        const response = await fetch(url);

        if (!response.ok) {
            throw new Error("Backend error: " + response.status);
        }

        const data = await response.json();
        latestOpenAQStations = Array.isArray(data.stations) ? data.stations : [];

        // Remove old station markers
        stationLayer.clearLayers();

        (data.stations || []).forEach(station => {

            if (
                station.latitude == null ||
                station.longitude == null
            ) {
                return;
            }

            const measurements = station.measurements || [];

            const measurementHTML = measurements.length
                ? measurements.map(item => `
                    <p>
                        <b>${escapeHTML(item.parameter)}:</b>
                        ${item.value ?? "N/A"}
                        <br>
                        <small>${escapeHTML(item.datetime || "Time unavailable")}</small>
                    </p>
                `).join("")
                : "<p>No latest measurements available.</p>";

            const distance = station.distance_m != null
                ? (station.distance_m / 1000).toFixed(2) + " km"
                : "Not available";

            const popup = `
                <div>
                    <h3>${escapeHTML(station.name || "Unnamed station")}</h3>


                    <p><b>Distance:</b> ${distance}</p>

                    <p><b>Provider:</b>
                    ${escapeHTML(station.provider || "Not available")}</p>

                    <hr>
                    <b>Latest measurements</b>
                    ${measurementHTML}

                    <hr>
                    <small>Source: OpenAQ</small>
                </div>
            `;

            L.circleMarker(
                [station.latitude, station.longitude],
                {
                    radius: 8,
                    color: "#1565c0",
                    fillColor: "#42a5f5",
                    fillOpacity: 0.9,
                    weight: 2
                }
            )
            .bindPopup(popup)
            .addTo(stationLayer);
        });

        stationLayerStatus.textContent =
            `OpenAQ stations found: ${data.station_count}`;

        console.log("OpenAQ station data:", data);
        await loadConstructionSites();

    } catch (error) {

        console.error("OpenAQ error:", error);

        stationLayerStatus.textContent =
            "Unable to load monitoring stations.";
    }
}

const contractorStorageKeys = {
    profile: "ecotrixContractorProfile",
    projects: "ecotrixContractorProjects",
    activities: "ecotrixContractorActivities",
    session: "ecotrixContractorDemoSession"
};

function readStoredJSON(key, fallback) {
    const stored = localStorage.getItem(key);
    return stored ? JSON.parse(stored) : fallback;
}

function writeStoredJSON(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
}

function getProjects() {
    const projects = readStoredJSON(contractorStorageKeys.projects, []);
    if (!Array.isArray(projects)) {
        throw new Error("Saved project data is invalid. Clear this browser's EcoTrix project data and try again.");
    }
    return projects;
}

function getActivities() {
    const activities = readStoredJSON(contractorStorageKeys.activities, []);
    if (!Array.isArray(activities)) {
        throw new Error("Saved activity data is invalid. Clear this browser's EcoTrix activity data and try again.");
    }
    return activities;
}

function showStorageError(error, targetId) {
    console.error("Contractor dashboard storage error:", error);
    const target = document.getElementById(targetId);
    if (target) {
        target.textContent = "Browser storage is unavailable or invalid. Your data could not be loaded or saved: " + error.message;
    }
}

function escapeText(value) {
    return escapeHTML(value == null ? "" : value);
}

function syncLocationToBotpress(location) {
    if (!location) {
        try {
            location = JSON.parse(localStorage.getItem("ecotrixSelectedLocation"));
        } catch (error) {
            location = null;
        }
    }

    if (!location || location.name === "Identifying location...") {
        return;
    }

    try {
        localStorage.setItem("ecotrixSelectedLocation", JSON.stringify(location));
    } catch (error) {
        console.warn("Could not cache the selected location:", error);
    }

    if (!window.botpress?.updateUser) {
        return;
    }

    try {
       const botpressData = {
    selectedLocation: location.name,
    locationName: location.name,
    latitude: String(location.latitude),
    longitude: String(location.longitude),
    locationUpdatedAt: new Date().toISOString()
};


        const result = window.botpress.updateUser({
            data: botpressData
        });

        if (result?.catch) {
            result.catch(error => {
                console.warn("Could not update Botpress location:", error);
            });
        }

    } catch (error) {
        console.warn("Could not update Botpress location:", error);
    }
}

function showWorkspaceView(viewName) {
    document.getElementById("authView").hidden = true;
    document.getElementById("environmentalView").hidden = true;
    document.getElementById("environmentalFooter").hidden = true;
    document.getElementById("contractorApp").hidden = false;

    document.querySelectorAll(".workspace-view").forEach(view => {
        view.hidden = view.id !== "view-" + viewName;
    });
    document.querySelectorAll(".sidebar .nav-link[data-view]").forEach(button => {
        button.classList.toggle("active", button.dataset.view === viewName);
    });

    const headings = {
        overview: "Overview",
        projects: "My Projects",
        monitoring: "Environmental Monitoring",
        records: "Activity Records",
        alerts: "Environmental Alerts",
        profile: "Profile"
    };
    document.getElementById("workspaceHeading").textContent = headings[viewName] || "Overview";

    if (viewName === "monitoring") {
        window.setTimeout(() => map.invalidateSize(), 50);
    }
}

function showEcoTrixMap() {
    document.getElementById("authView").hidden = true;
    document.getElementById("contractorApp").hidden = true;
    document.getElementById("environmentalView").hidden = false;
    document.getElementById("environmentalFooter").hidden = false;
    const hasSession = sessionStorage.getItem(contractorStorageKeys.session) === "true";
    document.getElementById("returnToContractor").textContent =
        hasSession ? "← Return to contractor dashboard" : "Login / Dashboard";
    document.getElementById("headerLoginButton").textContent =
        hasSession ? "Dashboard" : "Login / Dashboard";
    window.setTimeout(() => map.invalidateSize(), 50);
}

function showAuthView() {
    document.getElementById("contractorApp").hidden = true;
    document.getElementById("environmentalView").hidden = true;
    document.getElementById("environmentalFooter").hidden = true;
    document.getElementById("authView").hidden = false;
}

function startDemoSession(profile) {
    try {
        sessionStorage.setItem(contractorStorageKeys.session, "true");
        document.getElementById("authView").hidden = true;
        updateProfileHeader(profile);
        renderContractorDashboard();
        showWorkspaceView("overview");
    } catch (error) {
        showStorageError(error, "loginMessage");
    }
}

function updateProfileHeader(profile) {
    document.getElementById("topbarName").textContent = profile.name;
    document.getElementById("profileAvatar").textContent =
        profile.name.trim().charAt(0).toUpperCase() || "C";
    document.getElementById("profileDetails").innerHTML = `
        <div class="profile-field"><span>Contractor / company</span><strong>${escapeText(profile.name)}</strong></div>
        <div class="profile-field"><span>Email</span><strong>${escapeText(profile.email)}</strong></div>
        <div class="profile-field"><span>Phone number</span><strong>${escapeText(profile.phone)}</strong></div>
        <div class="profile-field"><span>Company address</span><strong>${escapeText(profile.address)}</strong></div>
    `;
}

function projectStatus(project) {
    const today = getLocalDateInputValue();
    return project.startDate <= today && project.endDate >= today
        ? "Active"
        : project.startDate > today ? "Upcoming" : "Completed";
}

function getLocalDateInputValue() {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 10);
}

function projectRisk(project) {
    return project.monitoring && project.monitoring.risk
        ? project.monitoring.risk
        : "Data unavailable";
}

function riskClass(risk) {
    if (risk === "Elevated" || risk === "Moderate") {
        return "elevated";
    }
    if (risk === "High") {
        return "high";
    }
    if (risk === "Lower concern") {
        return "low";
    }
    return "";
}

function renderContractorDashboard() {
    let projects;
    let activities;
    try {
        projects = getProjects();
        activities = getActivities();
    } catch (error) {
        showStorageError(error, "projectFormMessage");
        return;
    }

    const activeCount = projects.filter(project => projectStatus(project) === "Active").length;
    const alertProjects = projects.filter(project =>
        project.monitoring && project.monitoring.alert
    );
    const attentionCount = projects.filter(project =>
        project.monitoring && ["Elevated", "High"].includes(project.monitoring.risk)
    ).length;

    document.getElementById("totalProjects").textContent = projects.length;
    document.getElementById("activeProjects").textContent = activeCount;
    document.getElementById("attentionProjects").textContent = attentionCount;
    document.getElementById("alertCount").textContent = alertProjects.length;

    const overviewProjects = document.getElementById("overviewProjects");
    overviewProjects.innerHTML = projects.length
        ? projects.slice(0, 5).map(project => `
            <div class="recent-project-row">
                <strong>${escapeText(project.name)}</strong>
                <span>${escapeText(project.location)}</span>
                <span>${escapeText(projectStatus(project))}</span>
            </div>
        `).join("")
        : "No projects yet. Add a project to get started.";

    const tableBody = document.getElementById("projectsTableBody");
    tableBody.innerHTML = projects.map(project => `
        <tr>
            <td>${escapeText(project.name)}</td>
            <td>${escapeText(project.location)}</td>
            <td>${escapeText(project.type)}</td>
            <td>${escapeText(project.startDate)} – ${escapeText(project.endDate)}</td>
            <td><span class="risk-badge ${riskClass(projectRisk(project))}">${escapeText(projectRisk(project))}</span></td>
            <td>
                <button type="button" class="table-action" data-project-action="monitor" data-id="${escapeText(project.id)}">Monitor</button>
                <button type="button" class="table-action" data-project-action="edit" data-id="${escapeText(project.id)}">Edit</button>
                <button type="button" class="table-action delete" data-project-action="delete" data-id="${escapeText(project.id)}">Delete</button>
            </td>
        </tr>
    `).join("");
    document.getElementById("projectsEmpty").hidden = projects.length > 0;

    const projectOptions = projects.map(project =>
        `<option value="${escapeText(project.id)}">${escapeText(project.name)}</option>`
    ).join("");
    const monitorSelect = document.getElementById("monitorProjectSelect");
    const selectedMonitorProject = monitorSelect.value;
    monitorSelect.innerHTML = '<option value="">Select a project</option>' + projectOptions;
    if (projects.some(project => project.id === selectedMonitorProject)) {
        monitorSelect.value = selectedMonitorProject;
    }
    const activityProject = document.getElementById("activityProject");
    const selectedActivityProject = activityProject.value;
    activityProject.innerHTML = '<option value="">Select a project</option>' + projectOptions;
    if (projects.some(project => project.id === selectedActivityProject)) {
        activityProject.value = selectedActivityProject;
    }

    const activityBody = document.getElementById("activitiesTableBody");
    activityBody.innerHTML = activities.slice().reverse().map(activity => {
        const project = projects.find(item => item.id === activity.projectId);
        const statusClass = activity.status === "Completed" ? "completed" :
            activity.status === "Needs attention" ? "attention" : "";
        return `
            <tr>
                <td>${escapeText(activity.date)}</td>
                <td>${escapeText(project ? project.name : "Project removed")}</td>
                <td>${escapeText(activity.type)}</td>
                <td>${escapeText(activity.description)}</td>
                <td><span class="status-badge ${statusClass}">${escapeText(activity.status)}</span></td>
                <td><button type="button" class="table-action delete" data-activity-delete="${escapeText(activity.id)}">Delete</button></td>
            </tr>
        `;
    }).join("");
    document.getElementById("activitiesEmpty").hidden = activities.length > 0;

    renderAlerts(alertProjects);
}

function renderAlerts(alertProjects) {
    const alertsList = document.getElementById("alertsList");
    const alertsUpdated = document.getElementById("alertsUpdated");
    if (!alertProjects.length) {
        alertsList.innerHTML = '<p class="empty-state">No elevated indicators have been observed in a project check. Check available data to update this view.</p>';
        alertsUpdated.textContent = "No monitored alerts available.";
        return;
    }

    const latestCheck = alertProjects
        .map(project => project.monitoring.checkedAt)
        .filter(Boolean)
        .sort()
        .pop();
    alertsUpdated.textContent = "Based on project checks; latest check " +
        (latestCheck ? new Date(latestCheck).toLocaleString() : "time unavailable") + ".";
    alertsList.innerHTML = alertProjects.map(project => `
        <article class="alert-card">
            <h3>${escapeText(project.monitoring.alert.category)} · ${escapeText(project.name)}</h3>
            <p><strong>Related project:</strong> ${escapeText(project.name)} (${escapeText(project.location)})</p>
            <p>${escapeText(project.monitoring.alert.description)}</p>
            <p><strong>Suggested corrective action:</strong> ${escapeText(project.monitoring.alert.action)}</p>
            <p><strong>Data checked:</strong> ${escapeText(new Date(project.monitoring.checkedAt).toLocaleString())} · Regional indicator, not a site measurement.</p>
        </article>
    `).join("");
}

function resetProjectForm() {
    document.getElementById("projectForm").reset();
    document.getElementById("projectId").value = "";
    document.getElementById("projectLatitude").value = "";
    document.getElementById("projectLongitude").value = "";
    document.getElementById("projectFormHeading").textContent = "Add a construction project";
    document.getElementById("saveProjectButton").textContent = "Save project";
    document.getElementById("cancelProjectEdit").hidden = true;
}

function editProject(projectId) {
    const project = getProjects().find(item => item.id === projectId);
    if (!project) {
        document.getElementById("projectFormMessage").textContent = "That project could not be found.";
        return;
    }
    document.getElementById("projectId").value = project.id;
    document.getElementById("projectName").value = project.name;
    document.getElementById("projectLocation").value = project.location;
    document.getElementById("projectType").value = project.type;
    document.getElementById("projectStartDate").value = project.startDate;
    document.getElementById("projectEndDate").value = project.endDate;
    document.getElementById("projectLatitude").value = project.latitude == null ? "" : project.latitude;
    document.getElementById("projectLongitude").value = project.longitude == null ? "" : project.longitude;
    document.getElementById("projectFormHeading").textContent = "Edit construction project";
    document.getElementById("saveProjectButton").textContent = "Update project";
    document.getElementById("cancelProjectEdit").hidden = false;
    document.getElementById("projectFormMessage").textContent = "";
    document.getElementById("projectForm").scrollIntoView({ behavior: "smooth", block: "start" });
}

function openProjectMonitoring(projectId) {
    showWorkspaceView("monitoring");
    document.getElementById("monitorProjectSelect").value = projectId;
    checkProjectMonitoring();
}

async function resolveProjectCoordinates(project) {
    const latitude = project.latitude == null || project.latitude === ""
        ? NaN : Number(project.latitude);
    const longitude = project.longitude == null || project.longitude === ""
        ? NaN : Number(project.longitude);
    if (Number.isFinite(latitude) && Number.isFinite(longitude) &&
        latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180) {
        return { latitude, longitude };
    }

    const url = "https://nominatim.openstreetmap.org/search?" +
        new URLSearchParams({ q: project.location, format: "jsonv2", limit: "1" });
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error("Location lookup failed: " + response.status);
    }
    const results = await response.json();
    if (!results.length) {
        return null;
    }

    project.latitude = Number(results[0].lat);
    project.longitude = Number(results[0].lon);
    return { latitude: project.latitude, longitude: project.longitude };
}

function findMeasurement(station, names) {
    const normalizedNames = names.map(name => name.toLowerCase().replace(/[^a-z0-9]/g, ""));
    const measurement = (station && Array.isArray(station.measurements)
        ? station.measurements
        : []).find(item =>
            item.parameter && normalizedNames.includes(item.parameter.toLowerCase().replace(/[^a-z0-9]/g, "")) &&
            item.value != null && Number.isFinite(Number(item.value))
        );
    return measurement ? {
        value: Number(measurement.value),
        datetime: measurement.datetime || null
    } : null;
}

async function checkProjectMonitoring() {
    const projectId = document.getElementById("monitorProjectSelect").value;
    const message = document.getElementById("monitoringMessage");
    const result = document.getElementById("monitoringResult");
    if (!projectId) {
        message.textContent = "Select a project before checking available data.";
        return;
    }

    const button = document.getElementById("checkMonitoringButton");
    button.disabled = true;
    message.textContent = "Checking available environmental information...";
    result.textContent = "Loading available data. This can take a moment.";

    try {
        const projects = getProjects();
        const project = projects.find(item => item.id === projectId);
        if (!project) {
            throw new Error("The selected project is no longer available.");
        }

        const coordinates = await resolveProjectCoordinates(project);
        let airQuality = null;
        let airQualityError = null;
        let stationData = null;
        let stationError = null;

        if (coordinates) {
            const airUrl = "https://air-quality-api.open-meteo.com/v1/air-quality?" +
                new URLSearchParams({
                    latitude: coordinates.latitude,
                    longitude: coordinates.longitude,
                    current: "us_aqi,pm2_5,pm10",
                    timezone: "auto"
                });
            try {
                const response = await fetch(airUrl);
                if (!response.ok) {
                    throw new Error("Air-quality service returned HTTP " + response.status);
                }
                const data = await response.json();
                if (data.current) {
                    airQuality = data.current;
                }
            } catch (error) {
                airQualityError = error.message;
                console.error("Project air-quality lookup failed:", error);
            }

            try {
                const apiHost = window.location.hostname === "localhost" ? "localhost" : "127.0.0.1";
                const stationUrl = `http://${apiHost}:8000/api/openaq/stations?lat=${coordinates.latitude}&lon=${coordinates.longitude}&radius=10000`;
                const response = await fetch(stationUrl);
                if (!response.ok) {
                    throw new Error("Monitoring station service returned HTTP " + response.status);
                }
                stationData = await response.json();
            } catch (error) {
                stationError = error.message;
                console.error("Project OpenAQ lookup failed:", error);
            }
        }

        const stations = stationData && Array.isArray(stationData.stations)
            ? stationData.stations
            : [];
        const stationWithCoordinates = coordinates ? stations
            .filter(station => station.latitude != null && station.longitude != null &&
                Number.isFinite(Number(station.latitude)) &&
                Number.isFinite(Number(station.longitude)))
            .sort((a, b) => calculateDistance(coordinates.latitude, coordinates.longitude,
                Number(a.latitude), Number(a.longitude)) -
                calculateDistance(coordinates.latitude, coordinates.longitude,
                    Number(b.latitude), Number(b.longitude))) : [];
        const nearestStation = stationWithCoordinates[0] || null;
        const stationPM25 = findMeasurement(nearestStation, ["pm25", "pm2.5"]);
        const stationPM10 = findMeasurement(nearestStation, ["pm10"]);
        const modelPM25 = airQuality && airQuality.pm2_5 != null &&
            Number.isFinite(Number(airQuality.pm2_5))
            ? { value: Number(airQuality.pm2_5), datetime: airQuality.time || null }
            : null;
        const modelPM10 = airQuality && airQuality.pm10 != null &&
            Number.isFinite(Number(airQuality.pm10))
            ? { value: Number(airQuality.pm10), datetime: airQuality.time || null }
            : null;
        const pm25 = stationPM25 || modelPM25;
        const pm10 = stationPM10 || modelPM10;
        const pm25Source = stationPM25 ? "OpenAQ" : modelPM25 ? "Open-Meteo model estimate" : null;
        const pm10Source = stationPM10 ? "OpenAQ" : modelPM10 ? "Open-Meteo model estimate" : null;
        const aqi = airQuality && airQuality.us_aqi != null &&
            Number.isFinite(Number(airQuality.us_aqi)) ? Number(airQuality.us_aqi) : null;
        const stationDistance = nearestStation
            ? nearestStation.distance_m != null && Number.isFinite(Number(nearestStation.distance_m))
                ? (Number(nearestStation.distance_m) / 1000).toFixed(2) + " km"
                : (calculateDistance(coordinates.latitude, coordinates.longitude,
                    Number(nearestStation.latitude), Number(nearestStation.longitude)) / 1000).toFixed(2) + " km"
            : "Data unavailable";

        let risk = "Data unavailable";
        const hasRiskData = aqi != null || pm25 != null;
        if (hasRiskData) {
            if ((aqi != null && aqi > 100) || (pm25 && pm25.value > 35)) {
                risk = "Elevated";
            } else if ((aqi != null && aqi > 50) || (pm25 && pm25.value > 15)) {
                risk = "Moderate";
            } else {
                risk = "Lower concern";
            }
        }

        const checkedAt = new Date().toISOString();
        const alert = risk === "Elevated" ? {
            category: "Elevated regional pollution indicator",
            description: `Available regional data indicated ${aqi != null && aqi > 100 ? "an elevated modelled AQI" : "an elevated PM2.5 reading"} at the time checked. This is not a measurement at the construction site and does not indicate the site caused the pollution.`,
            action: "Consider dust suppression, covering materials and avoiding unnecessary dust-generating work while regional conditions remain elevated. Re-check current information before making site decisions."
        } : null;

        project.monitoring = {
            risk,
            checkedAt,
            aqi,
            aqiTime: airQuality && airQuality.time ? airQuality.time : null,
            pm25,
            pm10,
            pm25Source,
            pm10Source,
            stationName: nearestStation ? nearestStation.name || "Unnamed station" : null,
            stationDistance,
            stationSource: nearestStation ? "OpenAQ" : null,
            airQualitySource: airQuality ? "Open-Meteo Air Quality API (model estimate)" : null,
            stationError,
            airQualityError,
            alert
        };
        writeStoredJSON(contractorStorageKeys.projects, projects);
        renderContractorDashboard();
        renderMonitoringResult(project);
        const unavailableSources = [];
        if (!coordinates) {
            unavailableSources.push("project location could not be resolved");
        }
        if (airQualityError) {
            unavailableSources.push("modelled AQI/particulate data is unavailable");
        }
        if (stationError) {
            unavailableSources.push("nearby monitoring station data is unavailable");
        }
        message.textContent = unavailableSources.length
            ? "Data check complete; " + unavailableSources.join("; ") + "."
            : "Data check complete. See source and timestamp below.";
    } catch (error) {
        console.error("Project monitoring failed:", error);
        message.textContent = "Unable to complete this data check: " + error.message;
        result.textContent = "Data unavailable";
    } finally {
        button.disabled = false;
    }
}

function renderMonitoringResult(project) {
    const monitoring = project.monitoring;
    if (!monitoring) {
        document.getElementById("monitoringResult").innerHTML = "<p>Data unavailable</p>";
        return;
    }

    const formatValue = (measurement, unit) => measurement
        ? `${measurement.value.toFixed(1)} ${unit}`
        : "Data unavailable";
    const aqiText = monitoring.aqi == null
        ? "Data unavailable"
        : String(monitoring.aqi);
    const category = monitoring.aqi == null
        ? "Data unavailable"
        : getAQICategory(monitoring.aqi).text;
    const result = document.getElementById("monitoringResult");
    result.innerHTML = `
        <h3>${escapeText(project.name)} · ${escapeText(project.location)}</h3>
        <div class="monitoring-metrics">
            <div class="monitor-metric"><span>Nearby modelled US AQI</span><strong>${escapeText(aqiText)}</strong></div>
            <div class="monitor-metric"><span>AQI category</span><strong>${escapeText(category)}</strong></div>
            <div class="monitor-metric"><span>PM2.5 · regional</span><strong>${escapeText(formatValue(monitoring.pm25, "µg/m³"))}</strong></div>
            <div class="monitor-metric"><span>PM10 · regional</span><strong>${escapeText(formatValue(monitoring.pm10, "µg/m³"))}</strong></div>
            <div class="monitor-metric"><span>Potential regional risk</span><strong>${escapeText(monitoring.risk)}</strong></div>
        </div>
        <p class="monitoring-meta"><strong>Nearest station:</strong> ${escapeText(monitoring.stationName || "Data unavailable")} · <strong>Distance:</strong> ${escapeText(monitoring.stationDistance)}<br>
        <strong>Sources:</strong> ${escapeText(monitoring.airQualitySource || "Air quality: Data unavailable")} · ${escapeText(monitoring.stationSource || "Station readings: Data unavailable")}<br>
        <strong>Data sources and timestamps:</strong> AQI ${escapeText(monitoring.airQualitySource || "Data unavailable")} at ${escapeText(monitoring.aqiTime || "Data unavailable")} · PM2.5 ${escapeText(monitoring.pm25Source || "Data unavailable")} at ${escapeText(monitoring.pm25 && monitoring.pm25.datetime || "Data unavailable")} · PM10 ${escapeText(monitoring.pm10Source || "Data unavailable")} at ${escapeText(monitoring.pm10 && monitoring.pm10.datetime || "Data unavailable")}<br>
        <strong>Checked:</strong> ${escapeText(new Date(monitoring.checkedAt).toLocaleString())}</p>
        <p class="monitoring-meta">Nearby station readings are regional indicators, not direct construction-site measurements. They cannot establish that this project caused the measured pollution.</p>
        <p class="risk-recommendation">${monitoring.alert
            ? "Suggested action: " + escapeText(monitoring.alert.action)
            : "General good practice: suppress dust with water where appropriate, cover and properly transport/store materials, maintain equipment and dispose of waste correctly. Avoid unnecessary dust-generating activity during poor regional air-quality conditions."}</p>
    `;
}

document.querySelectorAll("[data-auth-tab]").forEach(button => {
    button.addEventListener("click", () => {
        const tab = button.dataset.authTab;
        document.querySelectorAll("[data-auth-tab]").forEach(item =>
            item.classList.toggle("active", item === button)
        );
        document.getElementById("loginForm").hidden = tab !== "login";
        document.getElementById("registerForm").hidden = tab !== "register";
        document.getElementById("loginMessage").textContent = "";
        document.getElementById("registerMessage").textContent = "";
    });
});

document.getElementById("registerForm").addEventListener("submit", event => {
    event.preventDefault();
    const message = document.getElementById("registerMessage");
    const phone = document.getElementById("contractorPhone").value.trim();
    if (!/^[+0-9() .-]{7,20}$/.test(phone) || phone.replace(/\D/g, "").length < 7) {
        message.textContent = "Enter a valid phone number with at least 7 digits.";
        return;
    }

    const profile = {
        name: document.getElementById("contractorName").value.trim(),
        email: document.getElementById("contractorEmail").value.trim().toLowerCase(),
        phone,
        address: document.getElementById("contractorAddress").value.trim()
    };
    try {
        writeStoredJSON(contractorStorageKeys.profile, profile);
        if (!localStorage.getItem(contractorStorageKeys.projects)) {
            writeStoredJSON(contractorStorageKeys.projects, []);
        }
        if (!localStorage.getItem(contractorStorageKeys.activities)) {
            writeStoredJSON(contractorStorageKeys.activities, []);
        }
        startDemoSession(profile);
    } catch (error) {
        showStorageError(error, "registerMessage");
    }
});

document.getElementById("loginForm").addEventListener("submit", event => {
    event.preventDefault();
    const message = document.getElementById("loginMessage");
    const email = document.getElementById("loginEmail").value.trim().toLowerCase();
    const password = document.getElementById("loginPassword").value;
    if (password.length < 8) {
        message.textContent = "Enter the 8-character demo password used to complete this form.";
        return;
    }
    try {
        const profile = readStoredJSON(contractorStorageKeys.profile, null);
        if (!profile || profile.email !== email) {
            message.textContent = "No demo profile matches that email in this browser. Register first.";
            return;
        }
        message.textContent = "Demo mode: password is not verified.";
        startDemoSession(profile);
    } catch (error) {
        showStorageError(error, "loginMessage");
    }
});

document.querySelectorAll(".sidebar .nav-link[data-view], .contractor-content [data-view]").forEach(button => {
    button.addEventListener("click", () => showWorkspaceView(button.dataset.view));
});

document.getElementById("logoutButton").addEventListener("click", () => {
    sessionStorage.removeItem(contractorStorageKeys.session);
    document.getElementById("contractorApp").hidden = true;
    document.getElementById("environmentalView").hidden = true;
    document.getElementById("environmentalFooter").hidden = true;
    showAuthView();
    document.getElementById("loginForm").reset();
    document.getElementById("loginMessage").textContent = "You have logged out of the demo session.";
});

document.getElementById("projectForm").addEventListener("submit", event => {
    event.preventDefault();
    const message = document.getElementById("projectFormMessage");
    const startDate = document.getElementById("projectStartDate").value;
    const endDate = document.getElementById("projectEndDate").value;
    if (endDate < startDate) {
        message.textContent = "Expected completion date must be on or after the start date.";
        return;
    }
    try {
        const projects = getProjects();
        const projectId = document.getElementById("projectId").value;
        const existing = projects.find(project => project.id === projectId);
        const project = {
            id: projectId || `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
            name: document.getElementById("projectName").value.trim(),
            location: document.getElementById("projectLocation").value.trim(),
            type: document.getElementById("projectType").value,
            startDate,
            endDate,
            latitude: document.getElementById("projectLatitude").value === ""
                ? null : Number(document.getElementById("projectLatitude").value),
            longitude: document.getElementById("projectLongitude").value === ""
                ? null : Number(document.getElementById("projectLongitude").value),
            monitoring: existing ? existing.monitoring || null : null
        };
        const updatedProjects = existing
            ? projects.map(item => item.id === projectId ? project : item)
            : projects.concat(project);
        writeStoredJSON(contractorStorageKeys.projects, updatedProjects);
        resetProjectForm();
        message.textContent = "Project saved in this browser.";
        renderContractorDashboard();
    } catch (error) {
        showStorageError(error, "projectFormMessage");
    }
});

document.getElementById("cancelProjectEdit").addEventListener("click", () => {
    resetProjectForm();
    document.getElementById("projectFormMessage").textContent = "";
});

document.getElementById("projectsTableBody").addEventListener("click", event => {
    const button = event.target.closest("[data-project-action]");
    if (!button) {
        return;
    }
    const projectId = button.dataset.id;
    try {
        if (button.dataset.projectAction === "edit") {
            editProject(projectId);
        } else if (button.dataset.projectAction === "monitor") {
            openProjectMonitoring(projectId);
        } else if (button.dataset.projectAction === "delete") {
            const project = getProjects().find(item => item.id === projectId);
            if (project && window.confirm(`Delete "${project.name}" and its monitoring data? Activity records will remain.`)) {
                writeStoredJSON(contractorStorageKeys.projects,
                    getProjects().filter(item => item.id !== projectId));
                renderContractorDashboard();
            }
        }
    } catch (error) {
        showStorageError(error, "projectFormMessage");
    }
});

document.getElementById("activityForm").addEventListener("submit", event => {
    event.preventDefault();
    const message = document.getElementById("activityFormMessage");
    try {
        const projects = getProjects();
        const projectId = document.getElementById("activityProject").value;
        if (!projects.some(project => project.id === projectId)) {
            message.textContent = "Select a valid project before saving this activity.";
            return;
        }
        const activities = getActivities();
        activities.push({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
            projectId,
            type: document.getElementById("activityType").value,
            date: document.getElementById("activityDate").value,
            description: document.getElementById("activityDescription").value.trim(),
            status: document.getElementById("activityStatus").value
        });
        writeStoredJSON(contractorStorageKeys.activities, activities);
        document.getElementById("activityForm").reset();
        document.getElementById("activityDate").value = getLocalDateInputValue();
        message.textContent = "Activity record saved in this browser.";
        renderContractorDashboard();
    } catch (error) {
        showStorageError(error, "activityFormMessage");
    }
});

document.getElementById("activitiesTableBody").addEventListener("click", event => {
    const button = event.target.closest("[data-activity-delete]");
    if (!button) {
        return;
    }
    try {
        const activities = getActivities().filter(activity =>
            activity.id !== button.dataset.activityDelete
        );
        writeStoredJSON(contractorStorageKeys.activities, activities);
        renderContractorDashboard();
    } catch (error) {
        showStorageError(error, "activityFormMessage");
    }
});

document.getElementById("checkMonitoringButton").addEventListener("click", checkProjectMonitoring);

document.getElementById("pickProjectLocation").addEventListener("click", () => {
    pendingProjectLocation = true;
    showEcoTrixMap();
    document.getElementById("searchStatus").textContent =
        "Choose a location on the map or search for a place. The selected location will be added to your project form.";
});

document.getElementById("openMapDashboard").addEventListener("click", showEcoTrixMap);
document.getElementById("returnToContractor").addEventListener("click", () => {
    const profile = readStoredJSON(contractorStorageKeys.profile, null);
    if (profile && sessionStorage.getItem(contractorStorageKeys.session) === "true") {
        showWorkspaceView("monitoring");
    } else {
        showAuthView();
    }
});
document.getElementById("headerLoginButton").addEventListener("click", () => {
    const profile = readStoredJSON(contractorStorageKeys.profile, null);
    if (profile && sessionStorage.getItem(contractorStorageKeys.session) === "true") {
        showWorkspaceView("overview");
    } else {
        showAuthView();
    }
});
document.getElementById("continueWithoutLogin").addEventListener("click", showEcoTrixMap);

document.getElementById("activityDate").value = getLocalDateInputValue();

try {
    const profile = readStoredJSON(contractorStorageKeys.profile, null);
    if (profile && sessionStorage.getItem(contractorStorageKeys.session) === "true") {
        startDemoSession(profile);
    } else {
        showEcoTrixMap();
    }
} catch (error) {
    showStorageError(error, "loginMessage");
}

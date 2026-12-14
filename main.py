from fastapi import FastAPI
import os
import httpx
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv
from fastapi import HTTPException

load_dotenv()

OPENAQ_API_KEY = os.getenv("OPENAQ_API_KEY")
OPENAQ_BASE_URL = "https://api.openaq.org/v3"

app = FastAPI(
    title="EcoTrix API",
    description="Environmental Intelligence Platform",
    version="1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5500", "http://localhost:5500"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def home():
    return {"message": "Welcome to EcoTrix!", "status": "Running"}


@app.get("/health")
def health():
    return {"status": "healthy"}


@app.get("/api/openaq/stations")
async def get_nearby_stations(lat: float, lon: float, radius: int = 10000):
    if not OPENAQ_API_KEY:
        raise HTTPException(status_code=500, detail="OpenAQ API key is not configured.")

    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise HTTPException(status_code=400, detail="Invalid coordinates.")

    if not (1000 <= radius <= 25000):
        raise HTTPException(
            status_code=400, detail="Radius must be between 1000 and 25000 metres."
        )

    headers = {"X-API-Key": OPENAQ_API_KEY}

    try:
        async with httpx.AsyncClient(timeout=30) as client:

            # Find nearby monitoring stations
            response = await client.get(
                f"{OPENAQ_BASE_URL}/locations",
                headers=headers,
                params={
                    "coordinates": f"{lat},{lon}",
                    "radius": radius,
                    "limit": 20,
                    "iso": "IN",
                },
            )

            response.raise_for_status()

            locations = response.json().get("results", [])

            stations = []

            # Get latest measurements for each station
            for location in locations:
                try:
                    latest_response = await client.get(
                        f"{OPENAQ_BASE_URL}/locations/{location['id']}/latest",
                        headers=headers,
                    )
                    latest_response.raise_for_status()
                    latest_data = latest_response.json().get("results", [])
                except httpx.HTTPError:
                    latest_data = []

                # Match measurement sensor IDs to pollutant names
                sensor_map = {
                    sensor["id"]: sensor.get("parameter", {}).get("name")
                    for sensor in location.get("sensors", [])
                }

                measurements = []

                for item in latest_data:
                    parameter = sensor_map.get(item.get("sensorsId"))
                    datetime_value = item.get("datetime")
                    if isinstance(datetime_value, dict):
                        datetime_value = datetime_value.get("utc")

                    if parameter:
                        measurements.append(
                            {
                                "parameter": parameter,
                                "value": item.get("value"),
                                "datetime": datetime_value,
                            }
                        )

                coordinates = location.get("coordinates", {})

                stations.append(
                    {
                        "id": location["id"],
                        "name": location.get("name"),
                        "locality": location.get("locality"),
                        "latitude": coordinates.get("latitude"),
                        "longitude": coordinates.get("longitude"),
                        "distance_m": location.get("distance"),
                        "provider": location.get("provider", {}).get("name"),
                        "measurements": measurements,
                    }
                )

        return {
            "source": "OpenAQ",
            "searched_coordinates": {"latitude": lat, "longitude": lon},
            "radius_m": radius,
            "station_count": len(stations),
            "stations": stations,
        }

    except httpx.HTTPStatusError as error:
        print("OpenAQ API error:", error.response.text)

        raise HTTPException(
            status_code=502, detail=f"OpenAQ returned HTTP {error.response.status_code}"
        )

    except httpx.RequestError as error:
        print("OpenAQ connection error:", error)

        raise HTTPException(status_code=503, detail="Unable to connect to OpenAQ.")

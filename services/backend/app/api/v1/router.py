from fastapi import APIRouter

from app.api.v1.prescriptions import router as prescriptions_router
from app.api.v1.telemetry import router as telemetry_router
from app.api.v1.encounters import router as encounters_router
from app.api.v1.patients import router as patients_router
from app.api.v1.consent import router as consent_router
from app.api.v1.audit import router as audit_router
from app.api.v1.queue import router as queue_router
from app.api.v1.research import router as research_router
from app.api.v1.quorum import router as quorum_router
from app.api.v1.chat import router as chat_router
from app.api.v1.facilities import router as facilities_router
from app.api.v1.clinical import router as clinical_router
from app.api.v1.ingestion import router as ingestion_router
from app.api.v1.attachments import router as attachments_router
from app.api.v1.profiles import router as profiles_router
from app.core.config import settings
from app.models.prescription import HealthResponse

router = APIRouter(prefix="/api/v1")

# Mount sub-routers
router.include_router(facilities_router)
router.include_router(prescriptions_router)
router.include_router(telemetry_router)
router.include_router(encounters_router)
router.include_router(patients_router)
router.include_router(consent_router)
router.include_router(audit_router)
router.include_router(queue_router)
router.include_router(research_router)
router.include_router(quorum_router)
router.include_router(chat_router)
router.include_router(clinical_router)
router.include_router(ingestion_router)
router.include_router(attachments_router)
router.include_router(profiles_router)


@router.get(
    "/health",
    response_model=HealthResponse,
    tags=["Health"],
    summary="Backend health check",
)
async def health_check() -> HealthResponse:
    """
    Returns service status and current configuration summary.
    Used by CI/CD probes and evaluator demonstrations.
    """
    return HealthResponse(
        status="ok",
        version="0.1.0",
        ocr_engine=settings.OCR_ENGINE,
        fhir_parser=settings.FHIR_PARSER,
    )

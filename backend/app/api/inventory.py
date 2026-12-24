"""Module 9: REST API for Inventory, Stock Alerts, Bulk/CSV Updates & Restaurant Availability."""
from __future__ import annotations

import csv
import io
from typing import List, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.app.api.admin import log_audit, require_roles
from backend.app.database.session import get_db
from backend.app.models.models import Dish, InventoryAlert, InventoryTransaction, Restaurant, User
from backend.app.services.catalog_cache import invalidate_catalog_cache
from backend.app.services.commerce import CommerceError
from backend.app.services import inventory_service as svc

router = APIRouter(tags=["Inventory & Availability"])


def _raise(err: CommerceError):
    raise HTTPException(status_code=err.status_code, detail={"code": err.code, "message": err.message})


class InventoryUpdateRequest(BaseModel):
    available_quantity: Optional[int] = Field(default=None, ge=0)
    low_stock_threshold: Optional[int] = Field(default=None, ge=0)
    is_available: Optional[bool] = None
    reason: str = "Manual update"


class InventoryAdjustRequest(BaseModel):
    delta: int
    reason: str = "Manual stock adjustment"


class BulkInventoryItem(BaseModel):
    dish_id: str
    available_quantity: Optional[int] = Field(default=None, ge=0)
    is_available: Optional[bool] = None
    low_stock_threshold: Optional[int] = Field(default=None, ge=0)


class BulkInventoryRequest(BaseModel):
    items: List[BulkInventoryItem]
    reason: str = "Bulk inventory update"


class RestaurantAvailabilityUpdate(BaseModel):
    availability_status: str = Field(..., pattern="^(open|closed|temporarily_unavailable)$")
    accepts_orders: bool
    override_note: str = ""


# ---------- Public / Shared Read ----------

@router.get("/api/restaurants/{restaurant_id}/availability")
def api_get_restaurant_availability(restaurant_id: str, db: Session = Depends(get_db)):
    try:
        return svc.get_restaurant_availability_payload(db, restaurant_id)
    except CommerceError as e:
        _raise(e)


@router.put("/api/restaurants/{restaurant_id}/availability")
def api_update_restaurant_availability(
    restaurant_id: str,
    body: RestaurantAvailabilityUpdate,
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin", "restaurant_manager")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    try:
        payload = svc.update_restaurant_availability(
            db,
            restaurant_id,
            body.availability_status,
            body.accepts_orders,
            body.override_note,
        )
        log_audit(db, admin, role, "update_restaurant_availability", "restaurant", restaurant_id, body.model_dump())
        db.commit()
        return payload
    except CommerceError as e:
        _raise(e)


# ---------- Inventory Read & Alerts ----------

@router.get("/api/inventory")
def api_list_inventory(
    restaurant_id: Optional[str] = Query(default=None),
    status: Optional[str] = Query(default=None),
    q: str = Query(default=""),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    query = db.query(Dish)
    if restaurant_id:
        query = query.filter(Dish.restaurant_id == restaurant_id.strip().upper())
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.filter((Dish.name.ilike(like)) | (Dish.id.ilike(like)))
    dishes = query.order_by(Dish.restaurant_id.asc(), Dish.id.asc()).all()
    rest_names = {r.id: r.name for r in db.query(Restaurant.id, Restaurant.name).all()}

    items = [svc.serialize_dish_inventory(d, rest_names.get(d.restaurant_id, "")) for d in dishes]
    if status:
        st = status.strip().lower()
        items = [x for x in items if x["status"] == st]

    total = len(items)
    page = items[offset : offset + limit]
    return {"items": page, "total": total, "limit": limit, "offset": offset}


@router.get("/api/inventory/alerts")
def api_inventory_alerts(
    unresolved_only: bool = Query(default=True),
    _ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin", "restaurant_manager")),
    db: Session = Depends(get_db),
):
    q = db.query(InventoryAlert)
    if unresolved_only:
        q = q.filter(InventoryAlert.is_resolved.is_(False))
    rows = q.order_by(InventoryAlert.created_at.desc()).limit(200).all()
    return {
        "alerts": [
            {
                "alert_id": a.id,
                "dish_id": a.dish_id,
                "restaurant_id": a.restaurant_id,
                "alert_type": a.alert_type,
                "current_quantity": a.current_quantity,
                "threshold": a.threshold,
                "is_resolved": bool(a.is_resolved),
                "created_at": a.created_at.isoformat(),
                "resolved_at": a.resolved_at.isoformat() if a.resolved_at else None,
            }
            for a in rows
        ]
    }


@router.get("/api/inventory/transactions")
def api_inventory_transactions(
    dish_id: Optional[str] = Query(default=None),
    restaurant_id: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    _ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin", "restaurant_manager")),
    db: Session = Depends(get_db),
):
    q = db.query(InventoryTransaction)
    if dish_id:
        q = q.filter(InventoryTransaction.dish_id == dish_id.strip().upper())
    if restaurant_id:
        q = q.filter(InventoryTransaction.restaurant_id == restaurant_id.strip().upper())
    rows = q.order_by(InventoryTransaction.created_at.desc()).limit(limit).all()
    return {
        "transactions": [
            {
                "transaction_id": t.id,
                "dish_id": t.dish_id,
                "restaurant_id": t.restaurant_id,
                "transaction_type": t.transaction_type,
                "quantity_changed": t.quantity_changed,
                "resulting_quantity": t.resulting_quantity,
                "reference_order_id": t.reference_order_id,
                "performed_by": t.performed_by,
                "reason": t.reason,
                "created_at": t.created_at.isoformat(),
            }
            for t in rows
        ]
    }


def _csv_safe(value):
    """Neutralize spreadsheet formula-injection prefixes (=, +, -, @, tab, CR) on text cells."""
    if value is None or isinstance(value, (int, float, bool)):
        return value
    s = str(value)
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{s}"
    return s


@router.get("/api/inventory/export")
def api_export_inventory_csv(
    restaurant_id: Optional[str] = Query(default=None),
    _ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin", "restaurant_manager")),
    db: Session = Depends(get_db),
):
    q = db.query(Dish)
    if restaurant_id:
        q = q.filter(Dish.restaurant_id == restaurant_id.strip().upper())
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["dish_id", "restaurant_id", "name", "price", "available_quantity", "low_stock_threshold", "is_available"])
    for d in q.order_by(Dish.restaurant_id.asc(), Dish.id.asc()).all():
        w.writerow([
            _csv_safe(d.id),
            _csv_safe(d.restaurant_id),
            _csv_safe(d.name),
            d.price,
            "" if d.stock_quantity is None else d.stock_quantity,
            d.low_stock_threshold,
            d.is_available,
        ])
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="twiggy_inventory.csv"'},
    )


@router.post("/api/inventory/bulk-update")
def api_bulk_update_inventory(
    body: BulkInventoryRequest,
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin", "restaurant_manager")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    updated = 0
    errors = []
    for item in body.items:
        dish = db.query(Dish).filter(Dish.id == item.dish_id.strip().upper()).first()
        if not dish:
            errors.append({"dish_id": item.dish_id, "reason": "Dish not found."})
            continue
        if item.low_stock_threshold is not None:
            dish.low_stock_threshold = int(item.low_stock_threshold)
        if item.available_quantity is not None:
            cur = int(dish.stock_quantity) if dish.stock_quantity is not None else 0
            delta = int(item.available_quantity) - cur
            svc.apply_stock_adjustment(
                db,
                dish,
                delta=delta,
                performed_by=admin.id,
                reason=body.reason,
                tx_type="bulk_update",
            )
        if item.is_available is not None:
            dish.is_available = bool(item.is_available)
        updated += 1
    log_audit(db, admin, role, "bulk_update_inventory", "inventory", "batch", {"updated": updated, "errors": len(errors)})
    db.commit()
    invalidate_catalog_cache()
    return {"updated": updated, "errors": errors}


@router.post("/api/inventory/import-csv")
async def api_import_inventory_csv(
    file: UploadFile = File(...),
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin", "restaurant_manager")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    raw = (await file.read()).decode("utf-8", errors="ignore")
    reader = csv.DictReader(io.StringIO(raw))
    if not reader.fieldnames or "dish_id" not in reader.fieldnames:
        raise HTTPException(status_code=400, detail="CSV must contain a 'dish_id' header column.")

    valid_rows = []
    failed_rows = []
    for idx, row in enumerate(reader, start=2):
        did = (row.get("dish_id") or "").strip().upper()
        if not did or not db.query(Dish).filter(Dish.id == did).first():
            failed_rows.append({"row": idx, "dish_id": did, "reason": "Dish not found."})
            continue
        qty_str = (row.get("available_quantity") or "").strip()
        qty_val = None
        if qty_str != "":
            try:
                qty_val = int(qty_str)
                if qty_val < 0:
                    raise ValueError("negative")
            except ValueError:
                failed_rows.append({"row": idx, "dish_id": did, "reason": "Invalid available_quantity (must be integer >= 0)."})
                continue
        avail_str = (row.get("is_available") or "").strip().lower()
        avail_val = None
        if avail_str in ("true", "1", "yes"):
            avail_val = True
        elif avail_str in ("false", "0", "no"):
            avail_val = False
        valid_rows.append((did, qty_val, avail_val))

    for did, qty_val, avail_val in valid_rows:
        dish = db.query(Dish).filter(Dish.id == did).first()
        if qty_val is not None:
            cur = int(dish.stock_quantity) if dish.stock_quantity is not None else 0
            svc.apply_stock_adjustment(
                db, dish, delta=qty_val - cur, performed_by=admin.id, reason="CSV import", tx_type="csv_import"
            )
        if avail_val is not None:
            dish.is_available = avail_val

    log_audit(db, admin, role, "import_inventory_csv", "inventory", "csv", {"applied": len(valid_rows), "failed": len(failed_rows)})
    db.commit()
    invalidate_catalog_cache()
    return {"applied": len(valid_rows), "failed": failed_rows}


@router.get("/api/inventory/{dish_id}")
def api_get_dish_inventory(dish_id: str, db: Session = Depends(get_db)):
    d = db.query(Dish).filter(Dish.id == dish_id.strip().upper()).first()
    if not d:
        raise HTTPException(status_code=404, detail="Dish not found.")
    rest = db.query(Restaurant.name).filter(Restaurant.id == d.restaurant_id).first()
    return svc.serialize_dish_inventory(d, rest[0] if rest else "")


@router.put("/api/inventory/{dish_id}")
def api_set_dish_inventory(
    dish_id: str,
    body: InventoryUpdateRequest,
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin", "restaurant_manager")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    d = db.query(Dish).filter(Dish.id == dish_id.strip().upper()).with_for_update().first()
    if not d:
        raise HTTPException(status_code=404, detail="Dish not found.")
    if body.low_stock_threshold is not None:
        d.low_stock_threshold = int(body.low_stock_threshold)
    if body.available_quantity is not None:
        cur = int(d.stock_quantity) if d.stock_quantity is not None else 0
        svc.apply_stock_adjustment(
            db, d, delta=int(body.available_quantity) - cur, performed_by=admin.id, reason=body.reason, tx_type="manual_adjust"
        )
    if body.is_available is not None:
        d.is_available = bool(body.is_available)
    log_audit(db, admin, role, "set_inventory", "dish", d.id, body.model_dump(exclude_none=True))
    db.commit()
    invalidate_catalog_cache()
    rest = db.query(Restaurant.name).filter(Restaurant.id == d.restaurant_id).first()
    return svc.serialize_dish_inventory(d, rest[0] if rest else "")


@router.post("/api/inventory/{dish_id}/adjust")
def api_adjust_dish_inventory(
    dish_id: str,
    body: InventoryAdjustRequest,
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin", "restaurant_manager")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    d = db.query(Dish).filter(Dish.id == dish_id.strip().upper()).with_for_update().first()
    if not d:
        raise HTTPException(status_code=404, detail="Dish not found.")
    try:
        svc.apply_stock_adjustment(
            db, d, delta=body.delta, performed_by=admin.id, reason=body.reason, tx_type="manual_adjust"
        )
        log_audit(db, admin, role, "adjust_inventory", "dish", d.id, {"delta": body.delta, "reason": body.reason})
        db.commit()
        invalidate_catalog_cache()
        rest = db.query(Restaurant.name).filter(Restaurant.id == d.restaurant_id).first()
        return svc.serialize_dish_inventory(d, rest[0] if rest else "")
    except CommerceError as e:
        db.rollback()
        _raise(e)

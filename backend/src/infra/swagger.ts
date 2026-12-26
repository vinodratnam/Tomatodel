export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Tomato Dispatch Engine API',
    version: '1.0.0',
    description:
      'Production-style food delivery dispatch backend (modular monolith: API server + BullMQ worker). ' +
      'Covers authentication, orders with idempotency & state machine, HMAC-SHA256 payment webhooks, ' +
      'Redis GEO rider location ingestion, concurrent dispatch & offers, live SSE tracking with Haversine ETA, ' +
      'and strictly grounded AI order support.',
  },
  servers: [{ url: '/', description: 'Current server' }],
  tags: [
    { name: 'Health', description: 'Service readiness checks' },
    { name: 'Auth', description: 'Registration, login, and current identity' },
    { name: 'Users', description: 'User profile access and admin listing' },
    { name: 'Evaluation', description: 'Contest evaluation seeding hook (ENABLE_EVAL_HOOK=true)' },
    { name: 'Restaurants', description: 'Public restaurant discovery and available menus' },
    { name: 'Orders', description: 'Idempotent order creation, history, retrieval, and lifecycle transitions' },
    { name: 'Payments', description: 'HMAC-SHA256 verified payment webhooks' },
    { name: 'Riders', description: 'Rider location ingestion and offer lifecycle' },
    { name: 'Tracking', description: 'Realtime Server-Sent Events (SSE) order tracking and ETA' },
    { name: 'AI Support', description: 'Tool-grounded AI order support powered by Groq' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'HS256 JWT issued by /api/auth/register, /api/auth/login, or /api/eval/actors. Always passed in the Authorization header (query parameters are never accepted).',
      },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: {
                type: 'string',
                enum: [
                  'VALIDATION_ERROR',
                  'UNAUTHORIZED',
                  'FORBIDDEN',
                  'NOT_FOUND',
                  'CONFLICT',
                  'IDEMPOTENCY_CONFLICT',
                  'INVALID_STATE_TRANSITION',
                  'PAYMENT_REQUIRED',
                  'OFFER_EXPIRED',
                  'CAPACITY_EXCEEDED',
                  'INVALID_SIGNATURE',
                  'RATE_LIMITED',
                  'INTERNAL_ERROR',
                ],
              },
              message: { type: 'string' },
              details: { nullable: true },
            },
          },
        },
      },
      UserRole: {
        type: 'string',
        enum: ['CUSTOMER', 'RESTAURANT', 'RIDER', 'ADMIN'],
      },
      OrderStatus: {
        type: 'string',
        enum: ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'],
      },
      DispatchStatus: {
        type: 'string',
        enum: ['IDLE', 'SEARCHING', 'OFFERED', 'ASSIGNED', 'UNASSIGNED', 'CANCELLED'],
      },
      PaymentStatus: {
        type: 'string',
        enum: ['PENDING', 'PAID', 'FAILED'],
      },
      SafeUser: {
        type: 'object',
        required: ['id', 'email', 'role', 'createdAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          email: { type: 'string', format: 'email' },
          role: { $ref: '#/components/schemas/UserRole' },
          createdAt: { type: 'string', format: 'date-time' },
          customer: {
            nullable: true,
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              name: { type: 'string' },
              phone: { type: 'string', nullable: true },
            },
          },
          restaurant: {
            nullable: true,
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              name: { type: 'string' },
              lat: { type: 'number' },
              lng: { type: 'number' },
            },
          },
          rider: {
            nullable: true,
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              name: { type: 'string' },
              capacity: { type: 'integer' },
              reservedCount: { type: 'integer' },
              activeAssignmentsCount: { type: 'integer' },
              isActive: { type: 'boolean' },
            },
          },
        },
      },
      AuthResponse: {
        type: 'object',
        required: ['token', 'user'],
        properties: {
          token: { type: 'string' },
          user: { $ref: '#/components/schemas/SafeUser' },
        },
      },
      OrderItem: {
        type: 'object',
        required: ['id', 'menuItemId', 'itemName', 'unitPrice', 'quantity', 'lineTotal'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          menuItemId: { type: 'string', format: 'uuid', nullable: true },
          itemName: { type: 'string', example: 'Margherita Pizza' },
          unitPrice: { type: 'number', example: 299.5 },
          quantity: { type: 'integer', minimum: 1, maximum: 50, example: 2 },
          lineTotal: { type: 'number', example: 599.0 },
        },
      },
      OrderStatusHistoryItem: {
        type: 'object',
        required: ['id', 'fromStatus', 'toStatus', 'createdAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          fromStatus: { allOf: [{ $ref: '#/components/schemas/OrderStatus' }], nullable: true },
          toStatus: { $ref: '#/components/schemas/OrderStatus' },
          actorId: { type: 'string', format: 'uuid', nullable: true },
          actorRole: { type: 'string', nullable: true },
          reason: { type: 'string', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      OrderResponse: {
        type: 'object',
        required: ['id', 'status', 'total', 'customerId', 'restaurantId', 'dispatchStatus', 'paymentStatus'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          customerId: { type: 'string', format: 'uuid' },
          restaurantId: { type: 'string', format: 'uuid' },
          assignedRiderId: { type: 'string', format: 'uuid', nullable: true },
          status: { $ref: '#/components/schemas/OrderStatus' },
          dispatchStatus: { $ref: '#/components/schemas/DispatchStatus' },
          dispatchAttempts: { type: 'integer' },
          paymentStatus: { $ref: '#/components/schemas/PaymentStatus' },
          total: { type: 'number', example: 350.5 },
          dropoffLat: { type: 'number', example: 17.5 },
          dropoffLng: { type: 'number', example: 78.4 },
          estimatedDeliveryAt: { type: 'string', format: 'date-time', nullable: true },
          placedAt: { type: 'string', format: 'date-time' },
          acceptedAt: { type: 'string', format: 'date-time', nullable: true },
          readyAt: { type: 'string', format: 'date-time', nullable: true },
          pickedUpAt: { type: 'string', format: 'date-time', nullable: true },
          deliveredAt: { type: 'string', format: 'date-time', nullable: true },
          cancelledAt: { type: 'string', format: 'date-time', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
          items: {
            type: 'array',
            items: { $ref: '#/components/schemas/OrderItem' },
          },
          statusHistory: {
            type: 'array',
            items: { $ref: '#/components/schemas/OrderStatusHistoryItem' },
          },
        },
      },
      RiderOffersResponse: {
        type: 'object',
        required: ['offers'],
        properties: {
          offers: {
            type: 'array',
            items: {
              type: 'object',
              required: ['offer_id', 'order_id'],
              properties: {
                offer_id: { type: 'string', format: 'uuid' },
                order_id: { type: 'string', format: 'uuid' },
              },
            },
          },
        },
      },
      SupportAskResponse: {
        type: 'object',
        required: ['answer', 'delay_classification', 'tools_used', 'grounded_data', 'source'],
        properties: {
          answer: { type: 'string' },
          delay_classification: {
            type: 'string',
            enum: [
              'ORDER_CANCELLED',
              'ORDER_DELIVERED',
              'PAYMENT_PENDING',
              'RESTAURANT_ACCEPT_DELAY',
              'RESTAURANT_PREP_DELAY',
              'DISPATCH_NO_RIDER_UNASSIGNED',
              'DISPATCH_SEARCHING',
              'RIDER_OFFLINE_OR_STALE',
              'RIDER_EN_ROUTE_DELAY',
              'ON_TIME',
            ],
          },
          tools_used: {
            type: 'array',
            items: {
              type: 'string',
              enum: ['get_order_status', 'get_rider_location', 'get_order_timeline', 'classify_delay'],
            },
          },
          grounded_data: { type: 'object' },
          source: { type: 'string', enum: ['groq', 'fallback'] },
        },
      },
    },
  },
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Readiness probe checking PostgreSQL and Redis connectivity',
        responses: {
          '200': {
            description: 'All dependencies healthy',
            content: {
              'application/json': {
                example: { status: 'ok', checks: { database: true, redis: true }, timestamp: '2026-12-24T12:00:00.000Z' },
              },
            },
          },
          '503': { description: 'One or more dependencies unhealthy' },
        },
      },
    },
    '/api/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Register a CUSTOMER, RESTAURANT, or RIDER (ADMIN self-registration is blocked)',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                oneOf: [
                  {
                    type: 'object',
                    required: ['email', 'password', 'name', 'role'],
                    properties: {
                      email: { type: 'string', format: 'email' },
                      password: { type: 'string', minLength: 8, maxLength: 128 },
                      name: { type: 'string' },
                      role: { type: 'string', enum: ['CUSTOMER'] },
                      phone: { type: 'string' },
                    },
                  },
                  {
                    type: 'object',
                    required: ['email', 'password', 'name', 'role', 'lat', 'lng'],
                    properties: {
                      email: { type: 'string', format: 'email' },
                      password: { type: 'string', minLength: 8, maxLength: 128 },
                      name: { type: 'string' },
                      role: { type: 'string', enum: ['RESTAURANT'] },
                      lat: { type: 'number', minimum: -90, maximum: 90 },
                      lng: { type: 'number', minimum: -180, maximum: 180 },
                    },
                  },
                  {
                    type: 'object',
                    required: ['email', 'password', 'name', 'role'],
                    properties: {
                      email: { type: 'string', format: 'email' },
                      password: { type: 'string', minLength: 8, maxLength: 128 },
                      name: { type: 'string' },
                      role: { type: 'string', enum: ['RIDER'] },
                      capacity: { type: 'integer', minimum: 1, maximum: 20, default: 2 },
                    },
                  },
                ],
              },
            },
          },
        },
        responses: {
          '201': { description: 'User created', content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthResponse' } } } },
          '400': { description: 'Validation error', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          '409': { description: 'Email already exists', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        },
      },
    },
    '/api/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Authenticate and receive a Bearer JWT',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  email: { type: 'string', format: 'email' },
                  password: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Authenticated', content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthResponse' } } } },
          '400': { description: 'Validation error', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          '401': { description: 'Invalid credentials', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        },
      },
    },
    '/api/auth/me': {
      get: {
        tags: ['Auth'],
        security: [{ bearerAuth: [] }],
        summary: 'Get the currently authenticated user profile',
        responses: {
          '200': { description: 'Current user', content: { 'application/json': { schema: { type: 'object', properties: { user: { $ref: '#/components/schemas/SafeUser' } } } } } },
          '401': { description: 'Unauthorized', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        },
      },
    },
    '/api/users/me': {
      get: {
        tags: ['Users'],
        security: [{ bearerAuth: [] }],
        summary: 'Get own user profile',
        responses: {
          '200': { description: 'User profile', content: { 'application/json': { schema: { type: 'object', properties: { user: { $ref: '#/components/schemas/SafeUser' } } } } } },
          '401': { description: 'Unauthorized' },
        },
      },
    },
    '/api/users': {
      get: {
        tags: ['Users'],
        security: [{ bearerAuth: [] }],
        summary: 'List users (ADMIN only)',
        parameters: [
          { name: 'role', in: 'query', schema: { $ref: '#/components/schemas/UserRole' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
          { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0, default: 0 } },
        ],
        responses: {
          '200': { description: 'Paginated users list' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden (requires ADMIN)' },
        },
      },
    },
    '/api/users/{id}': {
      get: {
        tags: ['Users'],
        security: [{ bearerAuth: [] }],
        summary: 'Get user profile by ID (self or ADMIN only)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          '200': { description: 'User profile', content: { 'application/json': { schema: { type: 'object', properties: { user: { $ref: '#/components/schemas/SafeUser' } } } } } },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden' },
          '404': { description: 'Not found' },
        },
      },
    },
    '/api/eval/actors': {
      post: {
        tags: ['Evaluation'],
        summary: 'Seed test riders, restaurants, and customers with valid JWTs (only mounted when ENABLE_EVAL_HOOK=true)',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['near'],
                properties: {
                  riders: { type: 'integer', minimum: 0, maximum: 500, default: 0 },
                  restaurants: { type: 'integer', minimum: 0, maximum: 100, default: 0 },
                  customers: { type: 'integer', minimum: 0, maximum: 500, default: 0 },
                  near: {
                    type: 'object',
                    required: ['lat', 'lng'],
                    properties: {
                      lat: { type: 'number', minimum: -90, maximum: 90 },
                      lng: { type: 'number', minimum: -180, maximum: 180 },
                    },
                  },
                  rider_capacity: { type: 'integer', minimum: 1, maximum: 20, default: 2 },
                },
              },
              example: {
                riders: 10,
                restaurants: 2,
                customers: 5,
                near: { lat: 17.49, lng: 78.39 },
                rider_capacity: 2,
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Created actors with profile IDs and valid Bearer JWTs',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['riders', 'restaurants', 'customers'],
                  properties: {
                    riders: {
                      type: 'array',
                      items: {
                        type: 'object',
                        required: ['id', 'token', 'capacity'],
                        properties: {
                          id: { type: 'string', format: 'uuid' },
                          token: { type: 'string' },
                          capacity: { type: 'integer' },
                        },
                      },
                    },
                    restaurants: {
                      type: 'array',
                      items: {
                        type: 'object',
                        required: ['id', 'token'],
                        properties: {
                          id: { type: 'string', format: 'uuid' },
                          token: { type: 'string' },
                        },
                      },
                    },
                    customers: {
                      type: 'array',
                      items: {
                        type: 'object',
                        required: ['id', 'token'],
                        properties: {
                          id: { type: 'string', format: 'uuid' },
                          token: { type: 'string' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          '400': { description: 'Validation error' },
          '404': { description: 'Disabled (ENABLE_EVAL_HOOK=false)' },
        },
      },
    },
    '/api/restaurants/me/menu': {
      get: {
        tags: ['Restaurants'],
        security: [{ bearerAuth: [] }],
        summary: 'List all menu items (including unavailable) for the authenticated RESTAURANT',
        responses: {
          '200': { description: 'All menu items ({ restaurantId, items })' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden (RESTAURANT only)' },
        },
      },
      post: {
        tags: ['Restaurants'],
        security: [{ bearerAuth: [] }],
        summary: 'Create a new menu item for the authenticated RESTAURANT',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'price'],
                properties: {
                  name: { type: 'string', minLength: 1, maxLength: 120 },
                  description: { type: 'string', maxLength: 500, nullable: true },
                  price: { type: 'number', exclusiveMinimum: 0, maximum: 100000 },
                  imageUrl: { type: 'string', maxLength: 500, nullable: true },
                  isAvailable: { type: 'boolean', default: true },
                },
              },
            },
          },
        },
        responses: {
          '201': { description: 'Menu item created' },
          '400': { description: 'Validation error' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden (RESTAURANT only)' },
        },
      },
    },
    '/api/restaurants/me/menu/{itemId}': {
      patch: {
        tags: ['Restaurants'],
        security: [{ bearerAuth: [] }],
        summary: 'Update a menu item owned by the authenticated RESTAURANT',
        parameters: [{ name: 'itemId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  name: { type: 'string', minLength: 1, maxLength: 120 },
                  description: { type: 'string', maxLength: 500, nullable: true },
                  price: { type: 'number', exclusiveMinimum: 0, maximum: 100000 },
                  imageUrl: { type: 'string', maxLength: 500, nullable: true },
                  isAvailable: { type: 'boolean' },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Updated menu item' },
          '400': { description: 'Validation error' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden (not owner or not RESTAURANT)' },
          '404': { description: 'Menu item not found' },
        },
      },
      delete: {
        tags: ['Restaurants'],
        security: [{ bearerAuth: [] }],
        summary: 'Soft-delete (deactivate) a menu item owned by the authenticated RESTAURANT',
        parameters: [{ name: 'itemId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          '200': { description: 'Menu item deactivated ({ deactivated: true, item })' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden (not owner or not RESTAURANT)' },
          '404': { description: 'Menu item not found' },
        },
      },
    },
    '/api/restaurants': {
      get: {
        tags: ['Restaurants'],
        summary: 'List restaurants (public, paginated)',
        parameters: [
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
          { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0, default: 0 } },
        ],
        responses: {
          '200': { description: 'Paginated list of safe public restaurant records ({ restaurants, total, limit, offset })' },
        },
      },
    },
    '/api/restaurants/{id}': {
      get: {
        tags: ['Restaurants'],
        summary: 'Get public restaurant details by ID',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          '200': { description: 'Restaurant details ({ id, name, lat, lng })' },
          '400': { description: 'Invalid UUID' },
          '404': { description: 'Restaurant not found' },
        },
      },
    },
    '/api/restaurants/{id}/menu': {
      get: {
        tags: ['Restaurants'],
        summary: 'List available menu items for a restaurant',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          '200': { description: 'Available menu items ({ restaurantId, items })' },
          '400': { description: 'Invalid UUID' },
          '404': { description: 'Restaurant not found' },
        },
      },
    },
    '/api/orders': {
      get: {
        tags: ['Orders'],
        security: [{ bearerAuth: [] }],
        summary: 'List orders (CUSTOMER own, RESTAURANT own, ADMIN all; newest first)',
        parameters: [
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
          { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0, default: 0 } },
          { name: 'status', in: 'query', schema: { $ref: '#/components/schemas/OrderStatus' } },
        ],
        responses: {
          '200': { description: 'Paginated orders with items & statusHistory ({ orders, total, limit, offset })' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden (CUSTOMER, RESTAURANT, or ADMIN only)' },
        },
      },
      post: {
        tags: ['Orders'],
        security: [{ bearerAuth: [] }],
        summary: 'Create a new order (CUSTOMER only, requires Idempotency-Key)',
        description:
          'Supports both the legacy contest contract (`{ restaurantId, total, dropoffLat, dropoffLng }`) ' +
          'and the additive item-aware contract (`{ restaurantId, items: [{ menuItemId, quantity }], dropoffLat, dropoffLng, total? }`). ' +
          'When `items` is supplied, the server fetches authoritative prices from PostgreSQL `menu_items`, calculates `total` and `lineTotal` ' +
          'with `Prisma.Decimal`, persists immutable `order_items` snapshots, and rejects any client-supplied `total` that does not match exactly. ' +
          'Validates item existence (`404`), restaurant ownership (`400`), availability (`409`), and integer quantity `1..50` (aggregated per item, `400`).',
        parameters: [
          {
            name: 'Idempotency-Key',
            in: 'header',
            required: true,
            schema: { type: 'string', minLength: 1 },
            description: 'Composite uniqueness scoped per (customer_id, idempotency_key).',
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                oneOf: [
                  {
                    title: 'LegacyOrderRequest',
                    type: 'object',
                    required: ['restaurantId', 'total', 'dropoffLat', 'dropoffLng'],
                    properties: {
                      restaurantId: { type: 'string', format: 'uuid' },
                      total: { type: 'number', exclusiveMinimum: 0, maximum: 1000000 },
                      dropoffLat: { type: 'number', minimum: -90, maximum: 90 },
                      dropoffLng: { type: 'number', minimum: -180, maximum: 180 },
                    },
                  },
                  {
                    title: 'ItemAwareOrderRequest',
                    type: 'object',
                    required: ['restaurantId', 'items', 'dropoffLat', 'dropoffLng'],
                    properties: {
                      restaurantId: { type: 'string', format: 'uuid' },
                      items: {
                        type: 'array',
                        minItems: 1,
                        maxItems: 50,
                        items: {
                          type: 'object',
                          required: ['menuItemId', 'quantity'],
                          properties: {
                            menuItemId: { type: 'string', format: 'uuid' },
                            quantity: { type: 'integer', minimum: 1, maximum: 50 },
                          },
                        },
                      },
                      total: {
                        type: 'number',
                        exclusiveMinimum: 0,
                        maximum: 1000000,
                        description: 'Optional; if provided with items, must match the server-calculated Decimal total exactly.',
                      },
                      dropoffLat: { type: 'number', minimum: -90, maximum: 90 },
                      dropoffLng: { type: 'number', minimum: -180, maximum: 180 },
                    },
                  },
                ],
              },
              examples: {
                legacy: {
                  summary: 'Legacy contest contract',
                  value: {
                    restaurantId: '11111111-1111-1111-1111-111111111111',
                    total: 350.5,
                    dropoffLat: 17.5,
                    dropoffLng: 78.4,
                  },
                },
                itemAware: {
                  summary: 'Item-aware order with trusted server pricing',
                  value: {
                    restaurantId: '11111111-1111-1111-1111-111111111111',
                    items: [
                      { menuItemId: '22222222-2222-2222-2222-222222222222', quantity: 2 },
                    ],
                    dropoffLat: 17.5,
                    dropoffLng: 78.4,
                  },
                },
              },
            },
          },
        },
        responses: {
          '201': { description: 'Order created', content: { 'application/json': { schema: { $ref: '#/components/schemas/OrderResponse' } } } },
          '200': { description: 'Idempotent replay with identical payload', content: { 'application/json': { schema: { $ref: '#/components/schemas/OrderResponse' } } } },
          '400': { description: 'Missing Idempotency-Key, validation error, item from another restaurant, or mismatched total', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden (CUSTOMER only)' },
          '404': { description: 'Restaurant or menu item not found' },
          '409': { description: 'IDEMPOTENCY_CONFLICT (same key, different payload) or unavailable menu item', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        },
      },
    },
    '/api/orders/{id}': {
      get: {
        tags: ['Orders'],
        security: [{ bearerAuth: [] }],
        summary: 'Get order details and status history (owner CUSTOMER, owner RESTAURANT, assigned RIDER, or ADMIN)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          '200': { description: 'Order details', content: { 'application/json': { schema: { $ref: '#/components/schemas/OrderResponse' } } } },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden' },
          '404': { description: 'Order not found' },
        },
      },
    },
    '/api/orders/{id}/status': {
      post: {
        tags: ['Orders'],
        security: [{ bearerAuth: [] }],
        summary: 'Transition order status (PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED, or legal CANCELLED)',
        description:
          'Enforces payment gate (paymentStatus must be PAID before ACCEPTED), role/ownership permissions, ' +
          'atomic capacity release on DELIVERED/CANCELLED, and writes transactional outbox events ' +
          '(ORDER_READY on READY; TRACKING_STATUS_CHANGED / TRACKING_ORDER_DEACTIVATED on status transitions).',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['status'],
                properties: {
                  status: { $ref: '#/components/schemas/OrderStatus' },
                  reason: { type: 'string', minLength: 1, maxLength: 300 },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Order status updated', content: { 'application/json': { schema: { $ref: '#/components/schemas/OrderResponse' } } } },
          '400': { description: 'Validation error' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden for caller role/ownership' },
          '404': { description: 'Order not found' },
          '409': { description: 'INVALID_STATE_TRANSITION or PAYMENT_REQUIRED', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        },
      },
    },
    '/api/orders/{id}/track': {
      get: {
        tags: ['Tracking'],
        security: [{ bearerAuth: [] }],
        summary: 'Live order tracking stream (Server-Sent Events)',
        description:
          'Authenticated via Authorization: Bearer header ONLY (query-parameter JWTs are rejected). ' +
          'Allowed for owning CUSTOMER or ADMIN. On connect, the server subscribes to Redis Pub/Sub first, ' +
          'captures the global Redis INCR event watermark, reads the authoritative snapshot, emits `event: snapshot`, ' +
          'flushes buffered events newer than the watermark, and streams subsequent `location` and `status` events. ' +
          'Sends `: keepalive` comment heartbeats every 15 seconds. ETA uses a straight-line Haversine distance model ' +
          'adjusted by a 1.3x urban road factor (not real road-routing). Reconnecting clients receive an authoritative snapshot immediately.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          '200': {
            description: 'text/event-stream emitting `snapshot`, `location`, and `status` events with global monotonic `id:`',
            content: {
              'text/event-stream': {
                schema: { type: 'string' },
                example:
                  'id: 42\nevent: snapshot\ndata: {"id":"42","type":"snapshot","orderId":"...","timestamp":"...","data":{"status":"READY","dispatchStatus":"ASSIGNED","etaStatus":"LIVE","etaSeconds":420}}\n\n' +
                  ': keepalive\n\n',
              },
            },
          },
          '401': { description: 'Missing or invalid Bearer token' },
          '403': { description: 'Forbidden' },
          '404': { description: 'Order not found' },
        },
      },
    },
    '/api/payments/dev/pay': {
      post: {
        tags: ['Payments'],
        security: [{ bearerAuth: [] }],
        summary: 'Simulate payment.succeeded in development (requires NODE_ENV=development AND ENABLE_DEV_PAYMENT_SIM=true)',
        description:
          'CUSTOMER only (must own the order). Derives the amount from PostgreSQL, signs a real HMAC-SHA256 webhook payload on the server, ' +
          'verifies it via verifyWebhookSignature(), and executes processPaymentWebhook(). Returns 404 when disabled. Never exposes PAYMENT_WEBHOOK_SECRET.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['orderId'],
                properties: {
                  orderId: { type: 'string', format: 'uuid' },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Simulated payment processed (or idempotent replay)' },
          '400': { description: 'Validation error' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden (not owner or not CUSTOMER)' },
          '404': { description: 'Disabled or order not found' },
        },
      },
    },
    '/api/payments/webhook': {
      post: {
        tags: ['Payments'],
        summary: 'Receive payment.succeeded webhook verified by raw-body HMAC-SHA256',
        description:
          'Requires `X-Signature: t=<unix_seconds>,v1=<hex_hmac_sha256>`. ' +
          'Signature formula: `HMAC-SHA256(<PAYMENT_WEBHOOK_SECRET>, "<t>.<raw_request_body>")` compared using `timingSafeEqual`. ' +
          'Timestamp must be within `PAYMENT_WEBHOOK_TOLERANCE_SECONDS` (default 300s). ' +
          'Exact replay (same event `id` + same raw payload hash) returns `200 { received: true, duplicate: true }`. ' +
          'Reusing the same event `id` with a different payload returns `409 IDEMPOTENCY_CONFLICT`. ' +
          'Amounts are compared strictly using exact decimal precision (`Prisma.Decimal`) against both `payments.amount` and `orders.total`.',
        parameters: [
          {
            name: 'X-Signature',
            in: 'header',
            required: true,
            schema: { type: 'string' },
            description: 'Format: t=<unix_seconds>,v1=<64_char_lowercase_hex_hmac_sha256>',
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['id', 'type', 'data'],
                properties: {
                  id: { type: 'string', minLength: 1, maxLength: 255 },
                  type: { type: 'string', enum: ['payment.succeeded'] },
                  data: {
                    type: 'object',
                    required: ['order_id', 'amount'],
                    properties: {
                      order_id: { type: 'string', format: 'uuid' },
                      amount: {
                        oneOf: [{ type: 'number', exclusiveMinimum: 0 }, { type: 'string', pattern: '^\\d+(\\.\\d{1,2})?$' }],
                      },
                    },
                  },
                },
              },
              example: {
                id: 'evt_example_123',
                type: 'payment.succeeded',
                data: { order_id: '11111111-1111-1111-1111-111111111111', amount: 500.0 },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Processed or idempotent exact replay',
            content: {
              'application/json': {
                example: { received: true, duplicate: false, orderId: '11111111-1111-1111-1111-111111111111', paymentStatus: 'PAID' },
              },
            },
          },
          '400': { description: 'Invalid JSON, unsupported event type, or amount mismatch' },
          '401': { description: 'INVALID_SIGNATURE (missing, malformed, expired, or mismatched signature)' },
          '404': { description: 'Order or payment not found' },
          '409': { description: 'IDEMPOTENCY_CONFLICT or INVALID_STATE_TRANSITION' },
        },
      },
    },
    '/api/riders/{id}/location': {
      post: {
        tags: ['Riders'],
        security: [{ bearerAuth: [] }],
        summary: 'Ingest rider GPS ping (self RIDER only)',
        description:
          'Atomically updates Redis GEO (`riders:geo`), 60s TTL state hash (`rider:state:<id>`) using a monotonic Lua script ' +
          '(older timestamps never overwrite newer locations), and appends the sample to an untrimmed Redis Stream for batched PostgreSQL persistence.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['lat', 'lng'],
                properties: {
                  lat: { type: 'number', minimum: -90, maximum: 90 },
                  lng: { type: 'number', minimum: -180, maximum: 180 },
                  heading: { type: 'number', minimum: 0, maximum: 360 },
                  speed: { type: 'number', minimum: 0, maximum: 300 },
                },
              },
              example: { lat: 17.385, lng: 78.486, heading: 90, speed: 25 },
            },
          },
        },
        responses: {
          '200': { description: 'Location ingested' },
          '400': { description: 'Validation error' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden' },
        },
      },
    },
    '/api/riders/{id}/offers': {
      get: {
        tags: ['Riders'],
        security: [{ bearerAuth: [] }],
        summary: 'List active (PENDING & unexpired per DB clock_timestamp()) dispatch offers for a rider',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          '200': { description: 'Active offers', content: { 'application/json': { schema: { $ref: '#/components/schemas/RiderOffersResponse' } } } },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden' },
        },
      },
    },
    '/api/riders/{id}/offers/{offerId}/accept': {
      post: {
        tags: ['Riders'],
        security: [{ bearerAuth: [] }],
        summary: 'Accept a pending, unexpired dispatch offer (self RIDER only)',
        description:
          'Uses canonical lock order and PostgreSQL `clock_timestamp()` after acquiring row locks. ' +
          'Atomically converts `reserved_count - 1` into `active_assignments_count + 1` and inserts a `TRACKING_ORDER_ACTIVATED` outbox event.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'offerId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'Offer accepted and order assigned',
            content: {
              'application/json': {
                example: { offer_id: '...', order_id: '...', status: 'ACCEPTED', assignment_id: '...' },
              },
            },
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden' },
          '404': { description: 'Offer not found' },
          '409': { description: 'OFFER_EXPIRED or CONFLICT' },
        },
      },
    },
    '/api/riders/{id}/offers/{offerId}/reject': {
      post: {
        tags: ['Riders'],
        security: [{ bearerAuth: [] }],
        summary: 'Reject a pending dispatch offer (self RIDER only)',
        description:
          'Releases `reserved_count` exactly once and inserts a `DISPATCH_RETRY` outbox event in the same transaction.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'offerId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'Offer rejected',
            content: {
              'application/json': {
                example: { offer_id: '...', order_id: '...', status: 'REJECTED' },
              },
            },
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden' },
          '404': { description: 'Offer not found' },
          '409': { description: 'OFFER_EXPIRED or CONFLICT' },
        },
      },
    },
    '/api/support/ask': {
      post: {
        tags: ['AI Support'],
        security: [{ bearerAuth: [] }],
        summary: 'Ask a tool-grounded support question about an order (CUSTOMER owner or ADMIN, rate-limited 10/60s)',
        description:
          'Backend tools (`get_order_status`, `get_rider_location`, `get_order_timeline`, `classify_delay`) are bound strictly to the authorized `orderId`. ' +
          'Groq selects an answer intent only; the final factual answer is constructed deterministically from verified PostgreSQL/Redis facts. ' +
          'Falls back cleanly to deterministic output if Groq is unconfigured, times out, fails, or fails validation.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['orderId', 'question'],
                properties: {
                  orderId: { type: 'string', format: 'uuid' },
                  question: { type: 'string', minLength: 1, maxLength: 500 },
                },
              },
              example: {
                orderId: '11111111-1111-1111-1111-111111111111',
                question: 'Where is my order?',
              },
            },
          },
        },
        responses: {
          '200': { description: 'Grounded support response', content: { 'application/json': { schema: { $ref: '#/components/schemas/SupportAskResponse' } } } },
          '400': { description: 'Validation error' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden' },
          '404': { description: 'Order not found' },
          '429': { description: 'RATE_LIMITED (max 10 requests per 60 seconds per user)' },
        },
      },
    },
  },
} as const;

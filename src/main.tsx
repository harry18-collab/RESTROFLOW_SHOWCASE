import React from 'react'
import ReactDOM from 'react-dom/client'
import { RouterProvider } from 'react-router-dom'
import { router } from './routes/router'
import { AuthProvider } from './context/AuthContext'
import { RestaurantProvider } from './context/RestaurantContext'
import { MenuProvider } from './context/MenuContext'
import { TableProvider } from './context/TableContext'
import { OrderProvider } from './context/OrderContext'
import { NotificationProvider } from './context/NotificationContext'
import { ErrorBoundary } from './components/common/ErrorBoundary'
import './styles.css'
import './styles/portal-theme.css'
// Must load after every other stylesheet so its hand-tuned overrides win.
import './styles/light-theme.css'
import './styles/readability.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary label="RestroFlow">
      <AuthProvider>
        <RestaurantProvider>
          <MenuProvider>
            <TableProvider>
              <OrderProvider>
                <NotificationProvider>
                  <RouterProvider router={router} />
                </NotificationProvider>
              </OrderProvider>
            </TableProvider>
          </MenuProvider>
        </RestaurantProvider>
      </AuthProvider>
    </ErrorBoundary>
  </React.StrictMode>,
)

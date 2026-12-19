import { useOutletContext } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useAuth } from '../../../context/AuthContext';
import WaiterHeader from '../components/WaiterHeader';
import ReadyOrderCard from '../components/ReadyOrderCard';

export default function WaiterReadyOrdersPage() {
  const { user } = useAuth();
  const {
    readyOrders,
    isLoading,
    isRefreshing,
    connectionState,
    servingOrderNumber,
    refreshWorkspace,
    serveOrder,
  } = useOutletContext();

  const orderWord = readyOrders.length === 1 ? 'order is' : 'orders are';
  const floorLabel = user?.shiftDetails?.floor || 'Main floor';

  return (
    <>
      <WaiterHeader
        title="Ready to serve."
        subtitle={`${readyOrders.length} ${orderWord} waiting at the pass.`}
        connectionState={connectionState}
        isRefreshing={isRefreshing}
        onRefresh={refreshWorkspace}
      />

      <main className="flex-1 px-6 py-5 flex flex-col items-start gap-4">
        <span className="px-3 py-1 rounded-sm bg-secondary text-primary font-sans font-normal text-[12px] leading-[18px]">
          {floorLabel} · Ready at pass
        </span>

        <div className="w-full flex flex-col gap-4">
          {isLoading ? (
            <div className="w-full h-36 rounded-lg bg-surface/70 animate-pulse" />
          ) : (
            <AnimatePresence mode="popLayout" initial={false}>
              {readyOrders.length > 0 ? (
                readyOrders.map((order, index) => (
                  <ReadyOrderCard
                    key={order.id}
                    order={order}
                    index={index}
                    isServing={servingOrderNumber === order.orderNumber}
                    onMarkServed={serveOrder}
                  />
                ))
              ) : (
                <motion.div
                  key="empty-ready"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="w-full bg-surface rounded-lg p-6 flex flex-col items-start gap-2"
                >
                  <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
                    All orders served
                  </h2>
                  <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                    Nothing is currently waiting at the pass.
                  </p>
                  <button
                    type="button"
                    onClick={refreshWorkspace}
                    disabled={isRefreshing}
                    className="mt-1 bg-secondary text-primary rounded-md px-4 py-2 font-sans font-semibold text-[13px] leading-[18px] disabled:opacity-60"
                  >
                    {isRefreshing ? 'Refreshing…' : 'Refresh'}
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          )}
        </div>

        <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
          Only mark an order served once it reaches the guest.
        </p>
      </main>
    </>
  );
}
